"""DWG → DXF for the plan editor's furniture import (server/clear_room.py, POST /cad-convert).
Needs LibreDWG's dwg2dxf (brew install libredwg; on the server built from source); skipped without it.

    .venv/bin/python -m unittest tests.test_cad_convert -v
"""
import shutil
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'server'))
import clear_room  # noqa: E402

DWG = HERE / 'fixtures' / 'cad' / 'chair-2d.dwg'      # 2D chair symbol (a block, mm), AutoCAD 2018 format


class Detect(unittest.TestCase):
    def test_dwg_versions_only(self):
        self.assertTrue(clear_room.is_dwg(DWG.read_bytes()))
        self.assertTrue(clear_room.is_dwg(b'AC1015' + b'\0' * 200))
        self.assertFalse(clear_room.is_dwg(b'  0\nSECTION\n' + b' ' * 200))    # a DXF
        self.assertFalse(clear_room.is_dwg(b'%PDF-1.7' + b'\0' * 200))
        self.assertFalse(clear_room.is_dwg(b'AC1032'))                         # too short to be a drawing


@unittest.skipUnless(shutil.which(clear_room.DWG2DXF), 'dwg2dxf (LibreDWG) not installed')
class Convert(unittest.TestCase):
    def test_converts_to_ascii_dxf_with_the_drawing(self):
        out = clear_room.dwg_to_dxf(DWG.read_bytes()).decode()
        self.assertIn('SECTION', out[:200])
        self.assertIn('$INSUNITS', out)
        self.assertIn('CHAIR_TOP', out)                    # the block and its outlines survive
        self.assertGreaterEqual(out.count('LWPOLYLINE'), 3)

    def test_damaged_file_is_refused(self):
        with self.assertRaises(ValueError):
            clear_room.dwg_to_dxf(b'AC1032' + b'\x00\x01' * 400)


if __name__ == '__main__':
    unittest.main()
