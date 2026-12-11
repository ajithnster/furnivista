"""Writes office-mline.dxf and office-in-block.dxf, two other ways AutoCAD offices are drawn, for the layout
import tests: walls as MLINE multilines (200 mm outer, 100 mm partition), and the whole plan inside one block
inserted on a "FURNITURE LAYOUT" layer (lines on layer 0 inside). Run with ezdxf: python make_layout_variants.py <dir>"""
import sys
from pathlib import Path
import ezdxf

out = Path(sys.argv[1])

def desk_and_chair(doc, blk):
    desk = doc.blocks.new('DESK_1600')
    desk.add_lwpolyline([(-800, -400), (800, -400), (800, 400), (-800, 400)], close=True)
    chair = doc.blocks.new('TASK_CHAIR')
    chair.add_circle((0, 0), 250)
    for x in (4000, 6000):
        blk.add_blockref('DESK_1600', (x, 5000)); blk.add_blockref('TASK_CHAIR', (x, 4300))

# 1. Walls as multilines (MLINE style with two lines, scaled to the wall thickness).
doc = ezdxf.new('R2010', units=4); msp = doc.modelspace()
doc.layers.add('A-WALL')
style = doc.mline_styles.new('WALL2')
style.elements.append(0.5); style.elements.append(-0.5)
def mwall(points, t, close=False):
    ml = msp.add_mline(points, dxfattribs={'layer': 'A-WALL', 'style_name': 'WALL2', 'scale_factor': t}, close=close)
    ml.update_geometry()
mwall([(0, 0), (16000, 0), (16000, 10000), (0, 10000)], 200, close=True)
mwall([(11000, 10000), (11000, 6000), (13000, 6000)], 100)
mwall([(14000, 6000), (16000, 6000)], 100)
desk_and_chair(doc, msp)
doc.saveas(out / 'office-mline.dxf')

# 2. The whole plan inside one block on a furniture-sounding layer.
doc = ezdxf.new('R2010', units=4); msp = doc.modelspace()
doc.layers.add('FURNITURE LAYOUT')
plan = doc.blocks.new('PLAN_L3')
for x0, y0, x1, y1 in ((0, 0, 16000, 0), (0, 10000, 16000, 10000)):
    for off in (-100, 100): plan.add_line((x0, y0 + off), (x1, y1 + off))
for x0, y0, x1, y1 in ((0, 0, 0, 10000), (16000, 0, 16000, 10000)):
    for off in (-100, 100): plan.add_line((x0 + off, y0), (x1 + off, y1))
desk_and_chair(doc, plan)
msp.add_blockref('PLAN_L3', (250000, 80000), dxfattribs={'layer': 'FURNITURE LAYOUT'})   # far from the origin
doc.saveas(out / 'office-in-block.dxf')
