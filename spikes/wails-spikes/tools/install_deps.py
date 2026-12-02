#!/usr/bin/env python3
"""Minimal offline-friendly npm registry installer for this disposable spike.

npm itself currently hangs in this environment although curl can reach the
registry. This script resolves simple semver ranges and extracts package
tarballs into node_modules. It is intentionally not a general npm replacement.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = 'https://registry.npmjs.org/'


def fetch_json(url):
    with urllib.request.urlopen(url, timeout=20) as r:
        return json.load(r)


def esc_name(name):
    return name.replace('/', '%2f')


def parse_ver(v):
    m = re.match(r'^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$', v)
    if not m:
        return None
    return tuple(int(x) for x in m.groups())


def satisfies(version, spec):
    parsed = parse_ver(version)
    if parsed is None:
        return False
    spec = spec.strip()
    if not spec or spec == '*':
        return True
    # This spike only needs the simple npm range forms used by editor packages.
    alternatives = [x.strip() for x in spec.split('||')]
    return any(satisfies_one(version, parsed, one) for one in alternatives)


def cmp(a, b):
    return (a > b) - (a < b)


def satisfies_one(version, parsed, spec):
    if spec.startswith('^'):
        base = parse_ver(spec[1:])
        if base is None:
            return False
        major, minor, patch = base
        lower = cmp(parsed, base) >= 0
        if major > 0:
            upper = parsed[0] == major
        elif minor > 0:
            upper = parsed[0] == 0 and parsed[1] == minor
        else:
            upper = parsed[0] == 0 and parsed[1] == 0 and parsed[2] == patch
        return lower and upper
    if spec.startswith('~'):
        base = parse_ver(spec[1:])
        return base is not None and cmp(parsed, base) >= 0 and parsed[:2] == base[:2]
    if spec.startswith('>='):
        base = parse_ver(spec[2:].strip())
        return base is not None and cmp(parsed, base) >= 0
    if spec.startswith('='):
        return version == spec[1:].strip()
    if re.match(r'^\d+\.x$', spec):
        return parsed[0] == int(spec.split('.')[0])
    return version == spec


def resolve(meta, spec):
    versions = [v for v in meta['versions'] if satisfies(v, spec) and '-' not in v]
    if not versions:
        raise RuntimeError(f"no version of {meta['name']} satisfies {spec}")
    return sorted(versions, key=parse_ver)[-1]


def install_tree(initial):
    cache = {}
    queue = list(initial)
    selected = {}
    installed = set()

    while queue:
        name, spec = queue.pop(0)
        if name in cache:
            meta = cache[name]
        else:
            print(f'metadata {name}', flush=True)
            meta = fetch_json(REGISTRY + esc_name(name))
            cache[name] = meta
        key = (name, spec)
        if key in selected:
            continue
        version = resolve(meta, spec)
        selected[key] = version
        install_one(name, version, meta['versions'][version], installed)
        pkg = read_pkg(name)
        for dep, dep_spec in (pkg.get('dependencies') or {}).items():
            queue.append((dep, dep_spec))
    print(f'installed {len(installed)} packages', flush=True)


def target_dir(name):
    parts = name.split('/')
    return ROOT / 'node_modules' / Path(*parts)


def read_pkg(name):
    return json.loads((target_dir(name) / 'package.json').read_text())


def install_one(name, version, info, installed):
    dest = target_dir(name)
    marker = dest / 'package.json'
    if marker.exists():
        try:
            pkg = json.loads(marker.read_text())
            if pkg.get('version') == version:
                installed.add(name)
                return
        except Exception:
            pass
    print(f'install {name}@{version}', flush=True)
    tmp = tempfile.mkdtemp()
    try:
        tarpath = Path(tmp) / 'pkg.tgz'
        subprocess.run(['curl', '-fsSL', '--connect-timeout', '10', '--max-time', '60', info['dist']['tarball'], '-o', str(tarpath)], check=True)
        subprocess.run(['tar', '-xzf', str(tarpath), '-C', tmp], check=True)
        shutil.rmtree(dest, ignore_errors=True)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(Path(tmp) / 'package'), str(dest))
        installed.add(name)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    specs = json.loads((ROOT / 'spike-deps.json').read_text())
    install_tree(list(specs.items()))
