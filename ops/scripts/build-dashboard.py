#!/usr/bin/env python3
"""Rebuild ops/src/dashboard-html.js from ops/src/dashboard.html (the worker imports the page as a string)."""
import json, pathlib
src = pathlib.Path(__file__).resolve().parent.parent / 'src'
html = (src / 'dashboard.html').read_text()
(src / 'dashboard-html.js').write_text('// Generated from dashboard.html by ops/scripts/build-dashboard.py. Edit the .html, then re-run the script.\nexport const DASH_HTML = ' + json.dumps(html, ensure_ascii=False) + ';\n')
print('dashboard-html.js written,', len(html), 'chars')
