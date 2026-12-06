#!/usr/bin/env python3
"""Generate/check only Yaojing Android icon assets; Pillow is required.

The adaptive layer is 108 dp, but its normal masked viewport is the central
72 dp. Put the unchanged square artwork in that viewport and reflect only
its off-screen overscan. Do not use the old padded foreground + white back.
Previews are geometric simulations, not evidence of device installation.
"""
import argparse
import json
from pathlib import Path
import xml.etree.ElementTree as ET

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
RES = ROOT / "android/app/src/main/res"
ANDROID = "{http://schemas.android.com/apk/res/android}"


def generate_sources():
    source = Image.open(ASSETS / "yaojing_icon.png").convert("RGB")
    assert source.width == source.height and source.width % 4 == 0
    size = source.width
    # Adjacent reflected tiles meet the original's edge without a white seam.
    tiled = Image.new("RGB", (size * 3, size * 3))
    for row in range(3):
        for col in range(3):
            tile = ImageOps.mirror(source) if col != 1 else source
            tile = ImageOps.flip(tile) if row != 1 else tile
            tiled.paste(tile, (col * size, row * size))
    start, end = size * 3 // 4, size * 9 // 4
    background = tiled.crop((start, start, end, end))
    assert ImageChops.difference(
        background.crop((size // 4, size // 4, size * 5 // 4, size * 5 // 4)),
        source,
    ).getbbox() is None
    background.save(ASSETS / "yaojing_icon_background.png", optimize=True)
    # The complete illustration is on the background: avoid a duplicate panel
    # and independent foreground movement that would separate the two faces.
    Image.new("RGBA", source.size, (0, 0, 0, 0)).save(
        ASSETS / "yaojing_icon_foreground.png", optimize=True
    )


def viewport(layer):
    size = layer.width
    return layer.crop((size // 6, size // 6, size * 5 // 6, size * 5 // 6))


def mask_for(shape, size):
    mask = Image.new("L", (size, size))
    draw = ImageDraw.Draw(mask)
    if shape == "circle":
        draw.ellipse((0, 0, size - 1, size - 1), fill=255)
    elif shape == "rounded-square":
        draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=size // 5, fill=255)
    else:
        # Conventional fourth-power superellipse, not a vendor-specific mask.
        values = [255 if abs((x + .5 - size / 2) / (size / 2)) ** 4 +
                  abs((y + .5 - size / 2) / (size / 2)) ** 4 <= 1 else 0
                  for y in range(size) for x in range(size)]
        mask.putdata(values)
    return mask


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--generate-sources", action="store_true",
                        help="Write source layers only; then run flutter_launcher_icons")
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--before-foreground", type=Path)
    args = parser.parse_args()
    if args.generate_sources:
        generate_sources()
        print("Generated full-bleed background and transparent foreground sources")
        return
    if args.output_dir is None:
        parser.error("--output-dir is required for validation")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    source = Image.open(ASSETS / "yaojing_icon.png").convert("RGB")
    bg = Image.open(ASSETS / "yaojing_icon_background.png").convert("RGBA")
    fg = Image.open(ASSETS / "yaojing_icon_foreground.png").convert("RGBA")
    assert bg.getchannel("A").getextrema() == (255, 255)
    assert fg.getchannel("A").getbbox() is None
    assert ImageChops.difference(viewport(bg).convert("RGB"), source).getbbox() is None
    xml = ET.parse(RES / "mipmap-anydpi-v26/ic_launcher.xml").getroot()
    background_node = xml.find("background")
    foreground_inset = xml.find("foreground/inset")
    assert background_node is not None and foreground_inset is not None
    assert background_node.get(ANDROID + "drawable") == "@drawable/ic_launcher_background"
    assert foreground_inset.get(ANDROID + "inset") == "0%"
    backgrounds = sorted(RES.glob("drawable-*/ic_launcher_background.png"))
    foregrounds = sorted(RES.glob("drawable-*/ic_launcher_foreground.png"))
    assert len(backgrounds) == len(foregrounds) == 5
    for path in backgrounds:
        assert Image.open(path).convert("RGBA").getchannel("A").getextrema() == (255, 255)
    for path in foregrounds:
        assert Image.open(path).convert("RGBA").getchannel("A").getbbox() is None
    # Use the actual generated xxxhdpi resource, not only the source artwork.
    generated = Image.open(RES / "drawable-xxxhdpi/ic_launcher_background.png").convert("RGBA")
    current = viewport(generated).resize((480, 480), Image.Resampling.LANCZOS)
    before = None
    if args.before_foreground:
        old = Image.open(args.before_foreground).convert("RGBA")
        old_layer = Image.new("RGBA", old.size, "white")
        inset = round(old.width * .16)
        old_layer.alpha_composite(old.resize((old.width - 2 * inset,) * 2), (inset, inset))
        before = viewport(old_layer).resize((480, 480), Image.Resampling.LANCZOS)
    shapes = ("circle", "squircle", "rounded-square")
    rows = [before, current] if before else [current]
    sheet = Image.new("RGB", (1500, len(rows) * 550), "#d4d9e2")
    label = ImageDraw.Draw(sheet)
    results = {}
    for row, image in enumerate(rows):
        for col, shape in enumerate(shapes):
            mask = mask_for(shape, 480)
            shown = image.copy()
            shown.putalpha(mask)
            sheet.paste(shown, (col * 500 + 10, row * 550 + 40), shown)
            label.text((col * 500 + 10, row * 550 + 10),
                       ("BEFORE" if before and row == 0 else "AFTER") + " / " + shape, fill="black")
            # Count the complete four-pixel inner perimeter, including edges
            # touching the canvas (zero-pad before erosion).
            padded = ImageOps.expand(mask, border=4, fill=0)
            inner = padded.filter(ImageFilter.MinFilter(9)).crop((4, 4, 484, 484))
            ring = ImageChops.subtract(mask, inner)
            rgb = image.convert("RGB")
            pixels = [rgb.getpixel((x, y)) for y in range(480) for x in range(480)
                      if ring.getpixel((x, y))]
            assert all(isinstance(pixel, tuple) for pixel in pixels)
            near_white = sum(isinstance(pixel, tuple) and min(pixel) >= 248
                             for pixel in pixels) / len(pixels)
            key = ("before" if before and row == 0 else "after") + "_" + shape
            results[key] = {"peripheral_pixels": len(pixels),
                            "near_white_fraction": near_white}
            if key.startswith("after"):
                assert near_white < .01, "Unexpected white peripheral gutter"
            shown.save(args.output_dir / (key + ".png"))
    sheet.save(args.output_dir / "mask-comparison.png")
    report = {"background_size": bg.size, "foreground_alpha_bbox": None,
              "viewport_source_pixels_preserved_exactly": True,
              "generated_background_count": len(backgrounds),
              "generated_foreground_count": len(foregrounds), "masks": results,
              "note": "Geometric 72/108 viewport previews; not device/OEM launcher verification."}
    (args.output_dir / "validation.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
