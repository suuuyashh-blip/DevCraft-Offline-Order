import fitz
from pathlib import Path
pdf = Path('attached_assets/DevCraft_1787982035430.pdf')
out = Path('.agents/outputs/devcraft_pdf')
out.mkdir(parents=True, exist_ok=True)
doc = fitz.open(pdf)
print('pages', doc.page_count)
print('metadata', doc.metadata)
for i, page in enumerate(doc):
    pix = page.get_pixmap(matrix=fitz.Matrix(2,2), alpha=False)
    path = out / f'page-{i+1}.png'
    pix.save(path)
    print(path, page.rect, 'images', len(page.get_images(full=True)))
