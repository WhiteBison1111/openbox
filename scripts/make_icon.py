import os
import struct
import zlib

out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src-tauri", "icons")
os.makedirs(out_dir, exist_ok=True)


def render_icon(size: int) -> bytearray:
    pixels = bytearray(size * size * 4)
    r_corner = size * 0.22
    for y in range(size):
        for x in range(size):
            cx = abs(x + 0.5 - size / 2) - (size / 2 - r_corner - 1)
            cy = abs(y + 0.5 - size / 2) - (size / 2 - r_corner - 1)
            dx = max(cx, 0.0)
            dy = max(cy, 0.0)
            dist = (dx * dx + dy * dy) ** 0.5 + min(max(cx, cy), 0.0) - r_corner
            alpha = max(0.0, min(1.0, 0.5 - dist))

            t = (x + y) / (2.0 * size)
            r = int(59 + (79 - 59) * t)
            g = int(130 + (70 - 130) * t)
            b = int(246 + (229 - 246) * t)

            nx = (x + 0.5) / size
            ny = (y + 0.5) / size
            ax = abs(nx - 0.5)
            ay = abs(ny - 0.5)
            outer_sq = max(ax, ay)
            if 0.16 <= outer_sq <= 0.235:
                r, g, b = 255, 255, 255
            elif outer_sq < 0.16 and abs(ny - 0.44) <= 0.03:
                r, g, b = 255, 255, 255

            idx = (y * size + x) * 4
            pixels[idx] = r
            pixels[idx + 1] = g
            pixels[idx + 2] = b
            pixels[idx + 3] = int(alpha * 255)
    return pixels


def make_png(size: int, rgba: bytearray) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    for y in range(size):
        raw.append(0)
        raw.extend(rgba[y * size * 4 : (y + 1) * size * 4])
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


sizes = [16, 32, 48, 64, 128, 256]
pngs = [make_png(s, render_icon(s)) for s in sizes]

with open(os.path.join(out_dir, "icon.png"), "wb") as f:
    f.write(pngs[-1])

header = struct.pack("<HHH", 0, 1, len(sizes))
entries = bytearray()
offset = 6 + 16 * len(sizes)
for s, data in zip(sizes, pngs):
    w = 0 if s == 256 else s
    h = 0 if s == 256 else s
    entries.extend(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(data), offset))
    offset += len(data)

with open(os.path.join(out_dir, "icon.ico"), "wb") as f:
    f.write(header + bytes(entries) + b"".join(pngs))

print("Generated icon.ico and icon.png in", out_dir)
