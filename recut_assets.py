"""简单抠白底：原图是纯白背景，只把白色透明化即可。
不用颜色距离渐变（会把角色浅色边缘吃掉），直接白阈值 + 四边连通域。"""
from PIL import Image
import numpy as np
from collections import deque
import os

SRC = 'D:/Workbuddy_assignments/2026-12-07-21-02-47/zhongli-2d/assets'
OUT = 'D:/Workbuddy_assignments/2026-12-07-21-02-47/zhongli-paper2d/assets'


def cut_white(im, thresh=24):
    a = np.array(im.convert('RGB')).astype(np.float32)
    h, w, _ = a.shape
    # 背景是暖白 [250,247,240]；按颜色距离判定（JPEG 压缩噪点也能覆盖）
    bg = np.array([250, 247, 240], dtype=np.float32)
    dist = np.sqrt(((a - bg) ** 2).sum(axis=2))
    white = dist < thresh
    # 从四边 flood fill，只去掉与边缘连通的白，角色内部白色（衬衫/高光）保留
    vis = np.zeros((h, w), bool)
    dq = deque()
    for x in range(w):
        for y in (0, h - 1):
            if white[y, x] and not vis[y, x]:
                vis[y, x] = True; dq.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if white[y, x] and not vis[y, x]:
                vis[y, x] = True; dq.append((y, x))
    while dq:
        y, x = dq.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and white[ny, nx] and not vis[ny, nx]:
                vis[ny, nx] = True; dq.append((ny, nx))
    out = np.dstack([a.astype(np.uint8), np.where(vis, 0, 255).astype(np.uint8)])
    return Image.fromarray(out, 'RGBA')


def tight(im, pad=2):
    a = np.array(im); al = a[:, :, 3]
    ys, xs = np.where(al > 0)
    if len(xs) == 0: return im
    h, w = al.shape
    return im.crop((max(0, xs.min()-pad), max(0, ys.min()-pad),
                    min(w, xs.max()+pad+1), min(h, ys.max()+pad+1)))


def process(src, out, split=None):
    im = Image.open(os.path.join(SRC, src)).convert('RGB')
    if split:
        w, h = im.size
        for part, box in [('zhongli', (0, 0, split, h)), ('hutao', (split, 0, w, h))]:
            cut = tight(cut_white(im.crop(box)))
            cut.save(os.path.join(OUT, part + '-cut.png'))
            print(part, cut.size)
    else:
        cut = tight(cut_white(im))
        cut.save(os.path.join(OUT, out))
        print(out, cut.size)


process('duo.jpg', None, split=632)
for f in ['tiantiezui.jpg', 'venti.jpg', 'yede.jpg', 'hilichurl.jpg']:
    process(f, f.replace('.jpg', '-cut.png'))
print('done')
