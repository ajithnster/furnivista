"""Writes office-unnamed.dxf: furniture as real office drawings have it, for the layout import tests. The plan
is a bound external reference (every block and layer named "<drawing>$0$<name>"); chairs are anonymous blocks
("A$C6E0C578C") on wrong layers, known only by their size; a desk is a plain rectangle inside a block with its
chair ("1350 X 700 WS"); a door block is also placed on a wall layer; a "Grab rail editable" is not a table, and
a "12 seat" group 5 m wide is not one chair;
tables drawn as a diamond or as loose lines are found by the chairs round them, a desk-sized cabinet with no chair is not. Run with ezdxf: python make_layout_unnamed.py <dir>"""
import sys
from pathlib import Path
import ezdxf

out = Path(sys.argv[1])
X = 'FLOOR 12 - LAYOUT$0$'
doc = ezdxf.new('R2010', units=4); msp = doc.modelspace()
for name in ('A-WALL', 'GYPSUM PARTITION', 'I-FURN', 'DOOR', 'FIXTURES'): doc.layers.add(X + name)
for x0, y0, x1, y1 in ((0, 0, 20000, 0), (20000, 0, 20000, 12000), (20000, 12000, 0, 12000), (0, 12000, 0, 0)):
    for off in (-100, 100):
        dx, dy = (0, off) if y0 == y1 else (off, 0)
        msp.add_line((x0 + dx, y0 + dy), (x1 + dx, y1 + dy), dxfattribs={'layer': X + 'A-WALL'})

chair = doc.blocks.new(X + 'A$C6E0C578C')                    # a 620 × 560 chair, anonymous
chair.add_lwpolyline([(-310, -280), (310, -280), (310, 280), (-310, 280)], close=True)
chair.add_arc((0, 280), 300, 0, 180)
for i in range(4): msp.add_blockref(X + 'A$C6E0C578C', (3000 + i * 1500, 9000), dxfattribs={'layer': X + 'GYPSUM PARTITION'})

ws = doc.blocks.new(X + '1350 X 700 WS')                     # a desk rectangle and its chair
ws.add_lwpolyline([(0, 0), (1350, 0), (1350, 700), (0, 700)], close=True)
ws.add_blockref(X + 'A$C6E0C578C', (675, -400))
for i in range(3): msp.add_blockref(X + '1350 X 700 WS', (3000 + i * 2000, 3000), dxfattribs={'layer': X + 'I-FURN'})

door = doc.blocks.new(X + 'TRFGF')                            # a 900 door leaf and swing, near chair-sized
door.add_line((0, 0), (0, 900)); door.add_arc((0, 0), 900, 0, 90)
for i, layer in enumerate(('DOOR', 'A-WALL', 'A-WALL')): msp.add_blockref(X + 'TRFGF', (15000, 2000 + i * 3000), dxfattribs={'layer': X + layer})

rail = doc.blocks.new(X + 'Grab rail editable')
rail.add_lwpolyline([(0, 0), (760, 0), (760, 510), (0, 510)], close=True)
msp.add_blockref(X + 'Grab rail editable', (18000, 10000), dxfattribs={'layer': X + 'FIXTURES'})

group = doc.blocks.new(X + '12 seat')                         # 6 chairs each side of a 4000 × 1200 table
group.add_lwpolyline([(0, 0), (4000, 0), (4000, 1200), (0, 1200)], close=True)
for i in range(6):
    group.add_blockref(X + 'A$C6E0C578C', (330 + i * 670, -400)); group.add_blockref(X + 'A$C6E0C578C', (330 + i * 670, 1600), dxfattribs={'rotation': 180})
msp.add_blockref(X + '12 seat', (9000, 6000), dxfattribs={'layer': X + 'I-FURN'})
# A training table drawn as a diamond (a square turned 45°) with a chair on each side, a table drawn as four
# loose lines with two chairs, and a 2000 × 900 cabinet block (desk-sized) with no chair near it.
r = 707
msp.add_lwpolyline([(4000 + r, 6000), (4000, 6000 + r), (4000 - r, 6000), (4000, 6000 - r)], close=True, dxfattribs={'layer': X + 'I-FURN'})
for dx, dy in ((1100, 0), (-1100, 0), (0, 1100), (0, -1100)): msp.add_blockref(X + 'A$C6E0C578C', (4000 + dx, 6000 + dy), dxfattribs={'layer': X + 'I-FURN'})
for a, b in (((7000, 10000), (8800, 10000)), ((8800, 10000), (8800, 10800)), ((8800, 10800), (7000, 10800)), ((7000, 10800), (7000, 10000))):
    msp.add_line(a, b, dxfattribs={'layer': X + 'I-FURN'})
for x in (7500, 8300): msp.add_blockref(X + 'A$C6E0C578C', (x, 9600), dxfattribs={'layer': X + 'I-FURN'})
cab = doc.blocks.new(X + 'A$C999')
cab.add_lwpolyline([(0, 0), (2000, 0), (2000, 900), (0, 900)], close=True)
for i in range(3): msp.add_blockref(X + 'A$C999', (11500, 500 + i * 1500), dxfattribs={'layer': X + 'I-FURN'})
doc.saveas(out / 'office-unnamed.dxf')
