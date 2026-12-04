import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "extension", "icons")
SIZES = [16, 32, 48, 128]
SAMPLES = 4

BACKGROUND = (24, 24, 27)
RING = (255, 255, 255)
DOT = (200, 241, 105)


def rounded_rect_inside(x, y, size, radius):
    cx = min(max(x, radius), size - radius)
    cy = min(max(y, radius), size - radius)
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2


def shade(x, y, size):
    if not rounded_rect_inside(x, y, size, size * 0.22):
        return None
    center = size / 2
    distance = math.hypot(x - center, y - center)
    if distance <= size * 0.13:
        return DOT
    if size * 0.25 <= distance <= size * 0.33:
        return RING
    return BACKGROUND


def render(size):
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            totals = [0, 0, 0, 0]
            for sy in range(SAMPLES):
                for sx in range(SAMPLES):
                    color = shade(px + (sx + 0.5) / SAMPLES, py + (sy + 0.5) / SAMPLES, size)
                    if color:
                        totals[0] += color[0]
                        totals[1] += color[1]
                        totals[2] += color[2]
                        totals[3] += 1
            covered = totals[3]
            if covered:
                row += bytes([totals[0] // covered, totals[1] // covered, totals[2] // covered, round(255 * covered / SAMPLES ** 2)])
            else:
                row += bytes([0, 0, 0, 0])
        rows.append(bytes(row))
    return b"".join(rows)


def png(size, pixels):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(pixels, 9)) + chunk(b"IEND", b"")


os.makedirs(OUT_DIR, exist_ok=True)
for size in SIZES:
    with open(os.path.join(OUT_DIR, f"icon-{size}.png"), "wb") as file:
        file.write(png(size, render(size)))
print("icons written to", os.path.abspath(OUT_DIR))
