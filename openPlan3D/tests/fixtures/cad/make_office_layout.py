"""Writes office-layout.dxf: a synthetic AutoCAD-style office floor (millimetres) for the layout import
tests. 20 × 12 m, 200 mm outer walls and 100 mm partitions as double lines, door blocks with swings,
a meeting room with a table and 8 chairs (furniture layer), two 4-desk workstation clusters (nested
DESK / CHAIR blocks, one turned 90°), dimensions, room names, a title frame and a stray far-off line.
Run with ezdxf: python make_office_layout.py <out.dxf>"""
import sys
import ezdxf

doc = ezdxf.new('R2010', units=4)            # $INSUNITS 4 = millimetres
msp = doc.modelspace()
for name in ('A-WALL', 'A-DOOR', 'A-DIMS', 'A-ANNO-TEXT', 'I-FURN', 'TITLE'):
    doc.layers.add(name)

def wall(x0, y0, x1, y1, t, gaps=()):
    """A straight wall as two parallel lines (axis-aligned), with door gaps [(from, to)] along it."""
    horiz = y0 == y1
    a, b = (x0, x1) if horiz else (y0, y1)
    cuts = [a] + [v for g in sorted(gaps) for v in g] + [b]
    for s, e in zip(cuts[::2], cuts[1::2]):
        for off in (-t / 2, t / 2):
            if horiz: msp.add_line((s, y0 + off), (e, y0 + off), dxfattribs={'layer': 'A-WALL'})
            else: msp.add_line((x0 + off, s), (x0 + off, e), dxfattribs={'layer': 'A-WALL'})
    for g in gaps:                            # wall ends at the opening
        for v in g:
            if horiz: msp.add_line((v, y0 - t / 2), (v, y0 + t / 2), dxfattribs={'layer': 'A-WALL'})
            else: msp.add_line((x0 - t / 2, v), (x0 + t / 2, v), dxfattribs={'layer': 'A-WALL'})

# Outer walls 20 000 × 12 000 (centre lines), entry door in the bottom wall.
wall(0, 0, 20000, 0, 200, gaps=[(2000, 2900)])
wall(0, 12000, 20000, 12000, 200)
wall(0, 0, 0, 12000, 200)
wall(20000, 0, 20000, 12000, 200)
# Meeting room in the top right: 100 mm partitions, door at the bottom.
wall(14000, 7000, 20000, 7000, 100, gaps=[(15000, 15900)])
wall(14000, 7000, 14000, 12000, 100)

door = doc.blocks.new('DOOR_900')
door.add_line((0, 0), (0, 900)); door.add_arc((0, 0), 900, 0, 90)
msp.add_blockref('DOOR_900', (2000, 0), dxfattribs={'layer': 'A-DOOR'})
msp.add_blockref('DOOR_900', (15000, 7000), dxfattribs={'layer': 'A-DOOR'})

desk = doc.blocks.new('DESK_1400x700')
desk.add_lwpolyline([(-700, -350), (700, -350), (700, 350), (-700, 350)], close=True)
chair = doc.blocks.new('CHAIR_TASK')
chair.add_circle((0, 0), 250); chair.add_line((-250, 300), (250, 300))
cluster = doc.blocks.new('WS_CLUSTER_4')
for i, x in enumerate((-700, 700)):
    for y, rot in ((-350, 0), (350, 180)):
        cluster.add_blockref('DESK_1400x700', (x, y))
        cluster.add_blockref('CHAIR_TASK', (x, y + (-650 if y < 0 else 650)), dxfattribs={'rotation': rot})
msp.add_blockref('WS_CLUSTER_4', (5000, 6000), dxfattribs={'layer': 'I-FURN'})
msp.add_blockref('WS_CLUSTER_4', (9500, 6000), dxfattribs={'layer': 'I-FURN', 'rotation': 90})

table = doc.blocks.new('MEETING_TABLE')
table.add_lwpolyline([(-1500, -600), (1500, -600), (1500, 600), (-1500, 600)], close=True)
msp.add_blockref('MEETING_TABLE', (17000, 9500), dxfattribs={'layer': 'I-FURN'})
for x in (-1000, 0, 1000):
    msp.add_blockref('CHAIR_TASK', (17000 + x, 9500 - 950), dxfattribs={'layer': 'I-FURN'})
    msp.add_blockref('CHAIR_TASK', (17000 + x, 9500 + 950), dxfattribs={'layer': 'I-FURN', 'rotation': 180})
msp.add_blockref('CHAIR_TASK', (17000 - 1850, 9500), dxfattribs={'layer': 'I-FURN', 'rotation': 270})
msp.add_blockref('CHAIR_TASK', (17000 + 1850, 9500), dxfattribs={'layer': 'I-FURN', 'rotation': 90})

msp.add_text('OPEN OFFICE', height=300, dxfattribs={'layer': 'A-ANNO-TEXT'}).set_placement((6000, 2500))
msp.add_text('MEETING ROOM', height=300, dxfattribs={'layer': 'A-ANNO-TEXT'}).set_placement((16000, 11000))
msp.add_linear_dim(base=(0, -1500), p1=(0, 0), p2=(20000, 0), dxfattribs={'layer': 'A-DIMS'}).render()
msp.add_lwpolyline([(-3000, -4000), (24000, -4000), (24000, 15000), (-3000, 15000)], close=True, dxfattribs={'layer': 'TITLE'})
msp.add_line((900000, 900000), (901000, 900000))      # a stray far-off line on layer 0
doc.saveas(sys.argv[1])
