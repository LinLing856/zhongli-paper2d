# -*- coding: utf-8 -*-
"""
去白边（anti-white-halo）后处理。

问题：用户手抠的 PNG 虽然背景全透明，但轮廓上常残留一圈「不透明白色/浅色」像素
（原图白底抗锯齿留下的边）。画布缩放时双线性插值把这圈浅色和内部颜色混合，
人物边缘就出现一圈白边。

处理：1) alpha 二值化；2) 向内腐蚀 1px（切掉那圈浅色边）；
     3) 腐蚀后边界 2px 带内，用内部真实颜色向外扩散补色（避免插值把浅色带回去）。
原图备份到 assets/raw/，输出写回 assets/*-cut.png。
"""
import os, sys, shutil
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, 'assets')
RAW = os.path.join(ASSETS, 'raw')

FILES = ['zhongli', 'hutao', 'tiantiezui', 'yede', 'hilichurl', 'venti']


def erode(mask, W, H, times=1):
    cur = mask
    for _ in range(times):
        new = [bytearray(W) for _ in range(H)]
        for y in range(1, H - 1):
            row, up, dn, out = cur[y], cur[y - 1], cur[y + 1], new[y]
            for x in range(1, W - 1):
                if row[x] and up[x] and dn[x] and row[x - 1] and row[x + 1]:
                    out[x] = 1
        cur = new
    return cur


def process(name):
    src = os.path.join(ASSETS, name + '-cut.png')
    im = Image.open(src).convert('RGBA')
    W, H = im.size
    px = im.load()

    mask = [bytearray(1 if px[x, y][3] > 120 else 0 for x in range(W)) for y in range(H)]
    solid = erode(mask, W, H, 1)          # 切掉那圈浅色边
    core = erode(solid, W, H, 2)          # 真正的内部（颜色可信）

    # 颜色缓冲：内部直接用原色，边界带待补
    R = [[0] * W for _ in range(H)]
    G = [[0] * W for _ in range(H)]
    B = [[0] * W for _ in range(H)]
    known = [bytearray(W) for _ in range(H)]
    band = []
    for y in range(H):
        for x in range(W):
            if not solid[y][x]:
                continue
            r, g, b, _ = px[x, y]
            R[y][x], G[y][x], B[y][x] = r, g, b
            if core[y][x]:
                known[y][x] = 1
            else:
                band.append((x, y))

    # 3 轮由内向外扩散，把边界的浅色替换成附近真实颜色
    NB = ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1))
    for _ in range(3):
        nxt = []
        for (x, y) in band:
            sr = sg = sb = n = 0
            for dx, dy in NB:
                nx, ny = x + dx, y + dy
                if 0 <= nx < W and 0 <= ny < H and known[ny][nx]:
                    sr += R[ny][nx]; sg += G[ny][nx]; sb += B[ny][nx]; n += 1
            if n:
                R[y][x], G[y][x], B[y][x] = sr // n, sg // n, sb // n
                known[y][x] = 1
            else:
                nxt.append((x, y))
        band = nxt
        if not band:
            break

    out = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    op = out.load()
    keep = 0
    for y in range(H):
        for x in range(W):
            if solid[y][x]:
                op[x, y] = (R[y][x], G[y][x], B[y][x], 255)
                keep += 1
    os.makedirs(RAW, exist_ok=True)
    bak = os.path.join(RAW, name + '-raw.png')
    if not os.path.exists(bak):
        shutil.copy2(src, bak)
    out.save(src)
    print('%-10s %dx%d  保留像素 %d (%.1f%%)' % (name, W, H, keep, 100.0 * keep / (W * H)))


if __name__ == '__main__':
    for f in (sys.argv[1:] or FILES):
        process(f)
    print('done')
