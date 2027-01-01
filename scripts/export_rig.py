#!/usr/bin/env python3
"""把 Rigby2D 工程导出成界面用的骨骼数据和图集（需要 Pillow）：

    python3 scripts/export_rig.py art/didi.rigby ui/didi
    python3 scripts/export_rig.py art/kongming.rigby ui/kongming 1075

第三个参数是画面的可见高度（工程单位），个子高、会顶到窗口上沿时调大。

约定：循环动作里可见的槽位就是那个表情要显示的部件，中途可以用附件关键帧换；名叫 loop 的事件标出开场演完的
时刻，循环时从那里重来；hair_*、strand_* 骨骼会加惯性。
"""
import io, json, os, sys, zipfile
from PIL import Image

FPS, PAD = 30, 4
SIZES = [(2048, 2048), (4096, 2048), (4096, 4096)]   # 图集用放得下的最小一种；边长是 2 的幂，播放器才能缩小得干净
CENTER, BOTTOM = 0, -24                     # 画面中心 x、底边 y（工程单位）
BLINK = {'idle', 'think'}                   # 睁大眼睛的表情才眨眼
HAIR = {'1': .5, '2': .9, '3': 1.3}
CHANNELS = {'rotate': [0], 'translate': [1, 2], 'scale': [3, 4],
            'translateX': [1], 'translateY': [2], 'scaleX': [3], 'scaleY': [4]}


def bezier(c, x):
    """CSS cubic-bezier：给进度 x，求 y"""
    x1, y1, x2, y2 = c
    lo, hi = 0.0, 1.0
    for _ in range(24):
        t = (lo + hi) / 2
        if 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3 < x: lo = t
        else: hi = t
    return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3


def sample(keys, time):
    vec = lambda k: k['value'] if isinstance(k['value'], list) else [k['value']]
    after = next((i for i, k in enumerate(keys) if k['time'] > time), None)
    if after is None: return vec(keys[-1])
    if after == 0: return None              # 第一个关键帧之前是初始姿势
    a, b = keys[after - 1], keys[after]
    curve = a.get('curve')
    if curve == 'stepped': return vec(a)
    k = (time - a['time']) / (b['time'] - a['time'])
    if isinstance(curve, dict): k = bezier(curve['bezier'], k)
    return [p + (q - p) * k for p, q in zip(vec(a), vec(b))]


def pack(images):
    """按高度排成一行行，返回图集和每张图的位置"""
    for size in SIZES:
        at, x, y, row = {}, PAD, PAD, 0
        for name, im in sorted(images.items(), key=lambda t: -t[1].height):
            if x + im.width + PAD > size[0]: x, y, row = PAD, y + row + PAD, 0
            at[name] = (x, y, im.width, im.height)
            x, row = x + im.width + PAD, max(row, im.height)
        if y + row + PAD > size[1]: continue
        atlas = Image.new('RGBA', size)
        for name, im in images.items(): atlas.paste(im, at[name][:2])
        return atlas, at
    sys.exit('图集放不下，请缩小图片')


def main(source, out, height=1040):
    z = zipfile.ZipFile(source)
    p = json.loads(z.read('project.json'))
    if p.get('ik') or p.get('extra', {}).get('constraints'): sys.exit('播放器不支持 IK 和约束，请先烘焙成关键帧')

    images = {i['name']: Image.open(io.BytesIO(z.read(f"images/{i['name']}.png"))).convert('RGBA') for i in p['images']}
    atlas, at = pack(images)

    bones = []
    for b in p['bones']:
        if b.get('scale_x', 1) != 1 or b.get('scale_y', 1) != 1 or b.get('inherit', 'normal') != 'normal': sys.exit(f"播放器不支持 {b['name']} 的初始缩放或继承方式")
        o = dict(name=b['name'], parent=b.get('parent', -1), x=b.get('x', 0), y=b.get('y', 0), r=b.get('rotation', 0))
        if b['name'].startswith('hair_'): o['hair'] = HAIR.get(b['name'][-1], 1)
        if b['name'].startswith('strand_'): o['hair'] = 1
        bones.append(o)

    slots = []
    for s in p['slots']:
        a = s['attachments'][0]
        if a.get('type') != 'mesh' or 'weights' not in a: sys.exit(f"槽位 {s['name']} 需要是带权重的网格")
        ax, ay, w, h = at[a.get('image', a['name'])]
        uv = [round((ax + v * w) / atlas.width if i % 2 == 0 else (ay + v * h) / atlas.height, 5) for i, v in enumerate(a['uvs'])]
        weights = [[n for t in v for n in (t['bone'], round(t['x'], 2), round(t['y'], 2), round(t['weight'], 4))] for v in a['weights']]
        slots.append(dict(name=s['name'], uv=uv, tri=a['triangles'], w=weights))

    anims = {}
    for a in p['animations']:
        frames, tracks = round(a['duration'] * FPS) + 1, []
        for b in a.get('bones', []):
            for ch, keys in b.items():
                if ch == 'bone': continue
                if ch not in CHANNELS: sys.exit(f"播放器不支持通道 {ch}（{a['name']}）")
                rows = [sample(keys, i / FPS) for i in range(frames)]
                for j, c in enumerate(CHANNELS[ch]):
                    rest = 1 if c > 2 else 0
                    v = [rest if r is None else round(r[j], 4) for r in rows]
                    if any(q != rest for q in v): tracks.append(dict(bone=b['bone'], ch=c, v=v))
        keys = {s['slot']: s['attachment'] for s in a.get('slots', []) if s.get('attachment')}
        def shown(t):
            at = lambda i, s: next((k['value'] for k in reversed(keys.get(i, [])) if k['time'] <= t), s.get('attachment'))
            return [s['name'] for i, s in enumerate(p['slots']) if at(i, s)]
        cuts = [[t, shown(t)] for t in sorted({k['time'] for ks in keys.values() for k in ks if k['time'] > 0})]
        intro = next((e['time'] for e in a.get('events', []) if e['name'] == 'loop'), 0)
        anims[a['name']] = dict(frames=frames, tracks=tracks, blink=a['name'] in BLINK, show=shown(0),
                                **({'cuts': cuts} if cuts else {}), **({'from': intro} if intro else {}))

    os.makedirs(out, exist_ok=True)
    image = os.path.basename(os.path.normpath(out)) + '.webp'
    atlas.save(f'{out}/{image}', quality=92, method=6)
    with open(f'{out}/rig.json', 'w') as f:
        json.dump(dict(atlas=image, frame=[CENTER, BOTTOM, int(height)], bones=bones, slots=slots, anims=anims), f, separators=(',', ':'))
    print(f"{len(bones)} 根骨骼，{len(slots)} 个部件，动作：{' '.join(anims)}")


if __name__ == '__main__':
    main(*sys.argv[1:4])
