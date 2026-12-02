import zipfile, os, re
from xml.etree import ElementTree as ET

def extract_pptx_text(path):
    texts = []
    try:
        with zipfile.ZipFile(path, 'r') as z:
            slides = sorted([n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml', n)])
            for i, s in enumerate(slides):
                xml = z.read(s)
                root = ET.fromstring(xml)
                slide_texts = []
                for t in root.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}t'):
                    if t.text and t.text.strip():
                        slide_texts.append(t.text.strip())
                if slide_texts:
                    texts.append(f'-- Slide {i+1} --\n' + ' '.join(slide_texts))
    except Exception as e:
        texts.append(f'ERROR: {e}')
    return '\n'.join(texts)

files = [
    r'd:\Downloads\Ai_OS\extract\Business-Plan (1).pptx',
    r'd:\Downloads\Ai_OS\extract\BusinessModelCanvas-p1 (1).pptx',
    r'd:\Downloads\Ai_OS\extract\Lean-Startup.pptx',
    r'd:\Downloads\Ai_OS\extract\pitching (1).pptx',
    r'd:\Downloads\Ai_OS\extract\Marketing-for-Startups.pptx',
    r'd:\Downloads\Ai_OS\extract\Marketing-for-Startups-Pre-Incubation-Program.pptx',
    r'd:\Downloads\Ai_OS\extract\Operations-Management.pptx',
]

out_dir = r'd:\Downloads\Ai_OS\scripts'
for f in files:
    name = os.path.splitext(os.path.basename(f))[0]
    text = extract_pptx_text(f)
    out = os.path.join(out_dir, f'{name}.txt')
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write(text)
    print(f'Extracted: {name}.txt ({len(text)} chars)')
