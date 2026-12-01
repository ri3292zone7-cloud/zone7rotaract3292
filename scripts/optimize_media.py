"""Shrink the logos the pages actually render, without changing a filename.

Every logo here is drawn small — club marks at 168px (64px on mobile chips),
the Rotary wheel at 96px, the Rotaract wordmark at 58px tall — but the files
are 500-3900px. The browser downloads all of that and throws most of it away,
which is about half the homepage's image weight.

Two times the drawn size is the ceiling (2x screens), so the result is
visually identical and the pages keep their existing `src` paths.

    python scripts/optimize_media.py --dry-run
    python scripts/optimize_media.py
"""
import argparse
import io
import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (relative path, max edge in px, jpeg quality) — sized from the CSS that
# draws each one, not from guesswork.
TARGETS = [
    ('media/logos/balkumari.jpg', 400, 0.82),
    ('media/logos/baneshwor.jpg', 400, 0.82),
    ('media/logos/kathmanduheight.jpg', 400, 0.82),
    ('media/logos/kathmanduwest.jpg', 400, 0.82),
    ('media/logos/liberty.jpg', 400, 0.82),
    ('media/logos/newroadcity.jpg', 400, 0.82),
    ('media/logos/sankhu.jpg', 400, 0.82),
    ('media/logos/sukedhara.jpg', 400, 0.82),
    ('media/logos/tripureswor.jpg', 400, 0.82),
    ('media/logos/RotaryMoE-R_REV.png', 256, None),      # 96px wheel
    ('media/logos/RotaryMoE-R_Black.png', 256, None),
    ('media/logos/Rotaract-Simple_CMYK-Crop.png', 512, None),  # 58px tall
    ('media/logos/Rotaract-Simple_CMYK-C.png', 512, None),
    ('zone7_logos.png', 840, None),                      # drawn up to 420px
]


def optimised(path, max_edge, quality):
    img = Image.open(path)
    if img.mode in ('P', 'CMYK'):
        img = img.convert('RGBA' if 'transparency' in img.info or img.mode == 'P'
                           else 'RGB')
    if max(img.size) > max_edge:
        scale = max_edge / max(img.size)
        img = img.resize((max(1, round(img.width * scale)),
                          max(1, round(img.height * scale))), Image.LANCZOS)
    buf = io.BytesIO()
    if quality is None:
        img.save(buf, 'PNG', optimize=True)
    else:
        if img.mode == 'RGBA':
            img = img.convert('RGB')
        img.save(buf, 'JPEG', quality=int(quality * 100), optimize=True,
                 progressive=True, subsampling='4:2:0')
    return buf.getvalue()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--dry-run', action='store_true',
                    help='report the savings, write nothing')
    args = ap.parse_args(argv)

    before = after = 0
    print(f'{"file":44s} {"now":>8s} {"after":>8s}')
    for rel, max_edge, quality in TARGETS:
        path = os.path.join(ROOT, rel)
        if not os.path.exists(path):
            print(f'{rel:44s} {"missing":>8s}')
            continue
        old = os.path.getsize(path)
        try:
            new = optimised(path, max_edge, quality)
        except Exception as e:  # noqa: BLE001
            print(f'{rel:44s} FAIL {type(e).__name__}: {e}')
            continue
        before += old
        gain = old - len(new)
        if gain <= 0:
            after += old
            print(f'{rel:44s} {old // 1024:6d}KB {"keep":>8s}')
            continue
        after += len(new)
        print(f'{rel:44s} {old // 1024:6d}KB {len(new) // 1024:5d}KB  -{gain * 100 // old}%')
        if not args.dry_run:
            with open(path, 'wb') as fh:
                fh.write(new)

    print(f'TOTAL {before // 1024}KB -> {after // 1024}KB '
          f'({(before - after) // 1024}KB saved)'
          f'{"  [dry run]" if args.dry_run else ""}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
