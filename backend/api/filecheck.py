"""Printer-ready checks. Advice only: never blocks an upload."""
import io
import logging

logger = logging.getLogger(__name__)

# A4 in points, with a tolerance for scanners and odd exporters.
A4 = (595.0, 842.0)
TOL = 12.0


def _is_a4(w, h):
    w, h = sorted((float(w), float(h)))
    return abs(w - A4[0]) <= TOL and abs(h - A4[1]) <= TOL


def file_warnings(f, pages=None):
    """Return a list of plain-language warnings for an uploaded file."""
    name = (getattr(f, 'name', '') or '').lower()
    warnings = []
    try:
        f.seek(0)
        if name.endswith('.pdf'):
            try:
                from pypdf import PdfReader
            except ImportError:      # older installs only have PyPDF2
                from PyPDF2 import PdfReader
            reader = PdfReader(io.BytesIO(f.read()))
            if reader.is_encrypted:
                try:
                    ok = reader.decrypt('')
                except Exception:
                    ok = 0
                if not ok:
                    return ['This PDF is password protected. The printer may not be able to open it. Remove the password first.']
                warnings.append('This PDF has a password lock. Check that it prints correctly.')
            n = len(reader.pages)
            odd = 0
            for page in list(reader.pages)[:50]:
                box = page.mediabox
                if not _is_a4(box.width, box.height):
                    odd += 1
            if odd:
                warnings.append(f'{odd} page{"s are" if odd != 1 else " is"} not A4 size. They will be scaled to fit.')
            if n >= 1:
                try:
                    text = ''.join((p.extract_text() or '') for p in list(reader.pages)[:3]).strip()
                    has_images = any(len(p.images) for p in list(reader.pages)[:3])
                except Exception:
                    text, has_images = 'x', True
                if not text and not has_images:
                    warnings.append('The first pages look blank. Check that you chose the right file.')
        elif name.endswith(('.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif')):
            from PIL import Image
            img = Image.open(io.BytesIO(f.read()))
            w, h = img.size
            if min(w, h) < 800 or max(w, h) < 1100:
                warnings.append(f'This picture is small ({w} by {h} pixels). It may print blurry on A4.')
        elif name.endswith('.txt'):
            f.seek(0)
            if len(f.read(4096).strip()) == 0:
                warnings.append('This text file is empty.')
    except Exception as exc:  # a failed check must never break the upload
        logger.info('file_warnings skipped for %s: %s', name, exc)
    finally:
        try:
            f.seek(0)
        except Exception:
            pass
    return warnings
