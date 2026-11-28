from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"

SIZE = 512
img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded square with warm amber gradient
radius = 116
grad = Image.new("RGBA", (SIZE, SIZE))
gd = ImageDraw.Draw(grad)
for y in range(SIZE):
    t = y / SIZE
    r = int(246 + (214 - 246) * t)
    g = int(178 + (118 - 178) * t)
    b = int(84 + (24 - 84) * t)
    gd.line([(0, y), (SIZE, y)], fill=(r, g, b, 255))

mask = Image.new("L", (SIZE, SIZE), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([0, 0, SIZE - 1, SIZE - 1], radius=radius, fill=255)
img.paste(grad, (0, 0), mask)

# inner glassy highlight
highlight = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
hd = ImageDraw.Draw(highlight)
hd.rounded_rectangle([26, 26, SIZE - 27, SIZE // 2], radius=90, fill=(255, 255, 255, 26))
img = Image.alpha_composite(img, highlight)

# play triangle
d = ImageDraw.Draw(img)
cx, cy = SIZE / 2, SIZE / 2
tri = [(cx - 78, cy - 118), (cx - 78, cy + 118), (cx + 128, cy)]
d.polygon(tri, fill=(28, 18, 4, 255))

# small film notch dots
for i, y in enumerate([70, 116, 162]):
    d.rounded_rectangle([64, y, 88, y + 22], radius=10, fill=(28, 18, 4, 90))

img.save(ASSETS / "icon.png")
img.resize((256, 256), Image.LANCZOS).save(
    ASSETS / "icon.ico",
    sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
)
print("ok")
