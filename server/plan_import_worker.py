"""Runs one floor-plan image conversion for the showroom API (separate process, own venv with
numpy/scipy/pillow). Usage: plan_import_worker.py <image> <workdir> [px_per_cm]. Prints JSON to stdout:
{"project": {...}, "labels": [...], "scaleFrom": "...", "originPx": [x, y]}; the API deletes <workdir> afterwards.
px_per_cm: the image's exact scale (a DWG / DXF layout drawn by the editor); without it the scale is measured.
originPx: the image point that is the plan's (0, 0), so the caller can place things drawn on the same image."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / 'plan_import'))
from plan_to_openplan import ask_gemini_rest, convert  # noqa: E402

image, work = sys.argv[1], Path(sys.argv[2])
scale = float(sys.argv[3]) if len(sys.argv) > 3 else None
report = convert(image, work / 'plan.json', work, ask=ask_gemini_rest, px_per_cm=scale)
print(json.dumps({
    'project': json.loads((work / 'plan.json').read_text()),
    'labels': json.loads((work / 'labels.json').read_text()),
    'scaleFrom': report.get('scale_from', ''),
    'originPx': report.get('origin_px'),
}))
