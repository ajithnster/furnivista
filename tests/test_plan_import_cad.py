"""Plan import from CAD line drawings (AutoCAD exports): walls as thin parallel lines, black or white
background, coloured layers, millimetre dimensions. tools/plan-import, no network: the Gemini call is
replaced by a stub that answers what it would read off the drawing.

    .venv/bin/python -m unittest tests.test_plan_import_cad -v
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / 'tools' / 'plan-import'))
import cad_plans  # noqa: E402
from plan_geometry import classify_openings, geometry, regions  # noqa: E402
from plan_to_openplan import convert, parse_ft_in  # noqa: E402

TMP = Path(tempfile.mkdtemp(prefix='cad-plan-test-'))
SAMPLE = HERE.parent / 'rooms' / 'meeting-room' / 'sample-plan.jpg'
VARIANTS = {
    'white-4k.png': {},
    'black-4k.png': {'dark': True},
    'white-1600.jpg': {'px_per_mm': 0.1, 'jpeg': 75},
    'black-1200.png': {'px_per_mm': 0.075, 'dark': True},
}


def plan(name, **kw):
    path = TMP / name
    if not path.exists():
        cad_plans.draw(path, **kw)
    return str(path)


class LineDrawings(unittest.TestCase):
    def test_walls_rooms_and_openings(self):
        for name, kw in VARIANTS.items():
            with self.subTest(name):
                im, _, _, segs, mode = geometry(plan(name, **kw))
                self.assertEqual(mode, 'lines')
                regs = sorted(regions(im.shape, segs)[1], key=lambda r: -r['area_px'])
                self.assertEqual(len(regs), 2)
                # Both rooms in the drawing's proportions (7000 x 8000 and 4885 x 8000 mm).
                sizes = [(r['x1'] - r['x0'] + 1, r['y1'] - r['y0'] + 1) for r in regs]
                px_per_mm = sizes[0][1] / 8000
                for (w, h), (w_mm, h_mm) in zip(sizes, cad_plans.ROOMS_MM):
                    self.assertAlmostEqual(w / px_per_mm / w_mm, 1, delta=0.04)
                kinds = sorted(v['kind'] for v in classify_openings(im, segs).values())
                self.assertEqual(len(kinds), 4)                     # 2 windows, entrance, partition door
                self.assertEqual(kinds.count('glazed'), 2)

    def test_filled_walls_still_read_as_before(self):
        _, _, _, segs, mode = geometry(plan('filled.png', px_per_mm=0.12, filled=True))
        self.assertEqual(mode, 'solid')
        self.assertEqual(len(segs), 5)

    def test_autocad_sample_meeting_room(self):
        im, _, _, segs, mode = geometry(str(SAMPLE))
        self.assertEqual(mode, 'lines')
        self.assertEqual(len(regions(im.shape, segs)[1]), 1)


class Conversion(unittest.TestCase):
    def test_millimetre_sizes(self):
        self.assertAlmostEqual(parse_ft_in('7000 mm'), 700)
        self.assertAlmostEqual(parse_ft_in('4885mm'), 488.5)
        self.assertAlmostEqual(parse_ft_in('6.0 m'), 600)
        self.assertAlmostEqual(parse_ft_in("11'-4\""), 345.44)

    def test_scale_from_cad_dimensions(self):
        path = plan('white-4k.png')
        im, _, _, segs, _ = geometry(path)
        regs = sorted(regions(im.shape, segs)[1], key=lambda r: r['cx'])
        # What Gemini reads: the rooms are unnamed in its answer only by region number; sizes from the
        # chained dimension lines, in millimetres. One room has no name printed.
        def ask(clean, marked):
            return {'rooms': [{'region': 1, 'labels': [{'text': 'OPEN OFFICE', 'type': 'office', 'dimensions': '7000 mm x 8000 mm'}]},
                              {'region': 2, 'labels': [{'text': '', 'type': 'other', 'dimensions': '4885 mm x 8000 mm'}]}],
                    'openings': []}
        self.assertLess(regs[0]['cx'], regs[1]['cx'])
        work = TMP / 'convert'
        work.mkdir(exist_ok=True)
        report = convert(path, work / 'plan.json', work, ask=ask)
        self.assertEqual(report['mode'], 'lines')
        self.assertEqual(report['scale_from'], 'room dimensions')
        walls = json.loads((work / 'plan.json').read_text())['floors'][0]['walls']
        xs = [v for w in walls for v in (w['start']['x'], w['end']['x'])]
        ys = [v for w in walls for v in (w['start']['y'], w['end']['y'])]
        # wall centrelines: 12000 + 230 wide, 8000 + 230 deep (mm)
        self.assertAlmostEqual((max(xs) - min(xs)) / 1223, 1, delta=0.02)
        self.assertAlmostEqual((max(ys) - min(ys)) / 823, 1, delta=0.02)
        names = [label['name'] for label in json.loads((work / 'labels.json').read_text())]
        self.assertIn('Open office', names)

    def test_no_dimensions_or_doors_still_imports(self):
        """A ceiling plan of one room has neither: the scale comes from the walls, not an error."""
        path = str(SAMPLE)
        work = TMP / 'nodims'
        work.mkdir(exist_ok=True)
        report = convert(path, work / 'plan.json', work, ask=lambda c, m: {'rooms': [], 'openings': []})
        self.assertTrue(report['scale_from'].startswith(('door width', 'wall thickness')))
        self.assertGreater(report['walls'], 3)


if __name__ == '__main__':
    unittest.main()
