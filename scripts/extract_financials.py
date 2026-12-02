import os, re

files = [f for f in os.listdir(r'd:\Downloads\Ai_OS\scripts') if f.endswith('.txt')]

# Extract full context around every financial mention
fin_pattern = re.compile(
    r'(?:(?:Slide \d+)[^\n]*\n)?[^\n]*(?:\$[\d,\.]+|[\d,]+\s*EGP|\d+\s*%|\d+x\b|TAM|SAM|SOM|CAC|LTV|ROI|revenue|profit|margin|breakeven|cash\s*flow|unit\s*econom|payback|valuation|funding\s*amount|cost\s*structure|price|pricing|subscription|fee|salary|headcount|burn\s*rate)[^\n]*',
    re.IGNORECASE
)

for fname in sorted(files):
    path = os.path.join(r'd:\Downloads\Ai_OS\scripts', fname)
    text = open(path, encoding='utf-8').read()
    matches = fin_pattern.findall(text)
    if matches:
        print(f'\n{"="*60}')
        print(f'FILE: {fname}')
        print(f'{"="*60}')
        seen = set()
        for m in matches:
            m = m.strip()
            if m and m not in seen and len(m) > 10:
                seen.add(m)
                print(f'  • {m}')
