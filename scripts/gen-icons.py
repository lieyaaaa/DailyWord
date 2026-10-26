"""生成插件所需的 PNG 图标（纯标准库，无需 Pillow）。

用法: python scripts/gen-icons.py
"""
from __future__ import annotations

import os
import struct
import zlib
import math

BRAND = (59, 108, 246, 255)      # brand-500
WHITE = (255, 255, 255, 255)
SIZES = (16, 32, 48, 128)


def rounded_alpha(x: int, y: int, size: int, radius: float) -> bool:
    """判断像素是否落在圆角矩形内部。"""
    r = radius
    cx = min(max(x + 0.5, r), size - r)
    cy = min(max(y + 0.5, r), size - r)
    dx = x + 0.5 - cx
    dy = y + 0.5 - cy
    return dx * dx + dy * dy <= r * r


def render(size: int) -> bytes:
    radius = size * 0.22
    ring_out = size * 0.34
    ring_in = size * 0.20
    center = (size - 1) / 2.0

    rows: list[bytes] = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            if not rounded_alpha(x, y, size, radius):
                row += bytes((0, 0, 0, 0))
                continue
            dist = math.hypot(x - center, y - center)
            if ring_in <= dist <= ring_out:
                row += bytes(WHITE)
            else:
                row += bytes(BRAND)
        rows.append(bytes(row))

    raw = b"".join(b"\x00" + r for r in rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    return png


def main() -> None:
    out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "icons")
    os.makedirs(out_dir, exist_ok=True)
    for size in SIZES:
        path = os.path.join(out_dir, f"icon-{size}.png")
        with open(path, "wb") as fp:
            fp.write(render(size))
        print("generated:", path)


if __name__ == "__main__":
    main()
