#!/usr/bin/env python3
"""Scan the repository for personal or organisation data before every commit.

Usage:  python3 tools/scan_for_personal_data.py
Exit code 1 if anything suspicious is found.

Flags email addresses that are not example.com, long Google file IDs, inline images
(logos), and any term listed in tools/PRIVATE_terms.txt (one real name, ID or term per
line). PRIVATE_terms.txt is git-ignored: never commit it.
"""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP_DIRS = {'.git', 'node_modules'}
PATTERNS = {
    'email': re.compile(r'[A-Za-z0-9._%+-]+@(?!example\.com)[A-Za-z0-9.-]+\.[a-z]{2,}'),
    'google_id': re.compile(r"['\"][A-Za-z0-9_-]{28,60}['\"]"),
    'inline_image': re.compile(r'data:image/[a-z]+;base64,[A-Za-z0-9+/]{40,}'),
}

terms = []
p = os.path.join(ROOT, 'tools', 'PRIVATE_terms.txt')
if os.path.exists(p):
    terms = [t.strip() for t in open(p, encoding='utf-8') if t.strip()]

hits = 0
for d, dirs, files in os.walk(ROOT):
    dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
    for f in files:
        if f.startswith('PRIVATE') or f == os.path.basename(__file__):
            continue
        path = os.path.join(d, f)
        try:
            text = open(path, encoding='utf-8').read()
        except (UnicodeDecodeError, OSError):
            continue
        for n, line in enumerate(text.splitlines(), 1):
            for kind, rx in PATTERNS.items():
                for m in rx.findall(line):
                    print(f'{os.path.relpath(path, ROOT)}:{n}: {kind}: {m[:60]}')
                    hits += 1
            for t in terms:
                if re.search(r'(?i)(?<![a-z])' + re.escape(t) + r'(?![a-z])', line):
                    print(f'{os.path.relpath(path, ROOT)}:{n}: private term: {t}')
                    hits += 1

print(f'{hits} possible item(s) found.' if hits else 'Clean: nothing found.')
sys.exit(1 if hits else 0)
