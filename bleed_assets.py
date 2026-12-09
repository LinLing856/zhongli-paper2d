"""把用户抠好的 PNG 原样用上，只做一件事：把透明的像素染上邻近的纸色。

用户的 PNG 是"魔棒"抠的：alpha 只有 0 / 255，透明区域的 RGB 还是原来的白色 #fff。
浏览器缩小这张图时会做插值，边缘那圈就会把白色混出来 —— 这就是之前看到的白边。
这里**不动 alpha、不动轮廓**（还是他自己抠的那条边），只把 alpha=0 的像素的 RGB
用最近的不透明像素的颜色填进去。填完在 alpha=0 的地方画什么都看不见，但缩小时
插值拿到的是纸的颜色而不是白色，边缘就干净了。

    python bleed_assets.py            # 处理 assets/raw/ 下全部 6 张
    python bleed_assets.py venti      # 只处理某一张
"""
import sys
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).parent
RAW, OUT = ROOT / 'assets' / 'raw', ROOT / 'assets'
NAMES = ['zhongli', 'hutao', 'tiantiezui', 'yede', 'venti', 'hilichurl']
DEPTH = 10          # 往外染几圈（屏幕上看不见，只是给缩小时的插值留余量）


def bleed(img: Image.Image, depth: int = DEPTH) -> Image.Image:
    img = img.convert('RGBA')
    w, h = img.size
    px = img.load()
    solid = bytearray(w * h)          # 1 = 已经有可用颜色（原来的不透明像素 + 染过的）
    q = deque()
    for y in range(h):
        row = y * w
        for x in range(w):
            if px[x, y][3] >= 8:
                solid[row + x] = 1
                q.append((x, y, 0))
    while q:
        x, y, d = q.popleft()
        if d >= depth:
            continue
        r, g, b, _ = px[x, y]
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if not (0 <= nx < w and 0 <= ny < h):
                continue
            i = ny * w + nx
            if solid[i]:
                continue
            solid[i] = 1
            px[nx, ny] = (r, g, b, 0)   # alpha 保持 0，只换 RGB
            q.append((nx, ny, d + 1))
    return img


def main():
    picked = sys.argv[1:] or NAMES
    for n in picked:
        src = RAW / f'{n}-raw.png'
        if not src.exists():
            print(f'! 缺少 {src}')
            continue
        im = Image.open(src)
        bleed(im).save(OUT / f'{n}-card.png')
        print(f'✓ {n}: {im.size[0]}×{im.size[1]} → {n}-card.png')


if __name__ == '__main__':
    main()
