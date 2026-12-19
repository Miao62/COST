"""Create the tiny OFL super/subscript companion for offline operation.
This step is optional when building. Its output is included in assets/.
Run from the project root with Python and fonttools installed.
"""
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

source=TTFont("assets/LabDigits.woff")
old=source.getGlyphSet()
cm=source.getBestCmap()
fb=FontBuilder(1000,isTTF=True)
glyphs={".notdef":TTGlyphPen(None).glyph()}
metrics={".notdef":(400,0)}
codes={}
for text,y in [("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾",370),("₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎",-142)]:
    for dst,src in zip(text,"0123456789+-=()"):
        name=f"uni{ord(dst):04X}"
        pen=TTGlyphPen(None)
        old[cm[ord(src)]].draw(TransformPen(pen,(.665,0,0,.665,0,y)))
        glyphs[name]=pen.glyph()
        codes[ord(dst)]=name
        metrics[name]=(400,round(source["hmtx"][cm[ord(src)]][1]*.665))
fb.setupGlyphOrder(list(glyphs))
fb.setupCharacterMap(codes)
fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics(metrics)
fb.setupHorizontalHeader(ascent=992,descent=-250)
fb.setupNameTable({
    "familyName":"Lab Formula",
    "styleName":"Regular",
    "fullName":"Lab Formula Regular",
    "uniqueFontIdentifier":"1.0;LabFormula-Regular",
    "psName":"LabFormula-Regular",
    "version":"Version 1.0",
    "copyright":"Copyright 2020 The DM Mono Project Authors. Derived glyphs for COS(T).",
    "licenseDescription":"SIL Open Font License, Version 1.1",
    "licenseInfoURL":"https://openfontlicense.org/",
})
fb.setupOS2(sTypoAscender=992,sTypoDescender=-250,usWinAscent=992,usWinDescent=250)
fb.setupPost()
fb.font.flavor="woff"
fb.font.recalcTimestamp=False
fb.font["head"].created=fb.font["head"].modified=3800000000
fb.save(Path("assets/LabFormula.woff"))
