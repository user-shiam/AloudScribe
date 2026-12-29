"""Makes a copy a browser can play: small H.264 for video (HEVC from phones), AAC for sound only."""
import sys

import av
from av.filter import Graph
from av.stream import Disposition

# Quarter turns counter-clockwise, as phones record them, to the matching filter.
TURN = {0: None, 1: ("transpose", "cclock"), 2: ("transpose", "clock"), 3: ("transpose", "clock")}


def build(video, size, turns):
    graph = Graph()
    steps = [graph.add_buffer(template=video), graph.add("scale", f"{size[0]}:{size[1]}")]
    steps += [graph.add(*TURN[turns]) for _ in range(2 if turns == 2 else 1) if TURN[turns]]
    steps += [graph.add("format", "yuv420p"), graph.add("buffersink")]
    for a, b in zip(steps, steps[1:]):
        a.link_to(b)
    graph.configure()
    return graph


def has_picture(source):
    """Cover art in a music file does not count as video."""
    with av.open(source) as src:
        return any(not s.disposition & Disposition.attached_pic for s in src.streams.video)


def sound_only(source, target):
    with av.open(source) as src, av.open(target, "w", options={"movflags": "faststart"}) as out:
        stream = out.add_stream("aac", rate=src.streams.audio[0].rate)
        for frame in src.decode(audio=0):
            for packet in stream.encode(frame):
                out.mux(packet)
        for packet in stream.encode():
            out.mux(packet)


def main(source, target):
    if not has_picture(source):
        return sound_only(source, target)
    # The picture stream must exist before any sound is written, so look at one frame first.
    with av.open(source) as src:
        first = next(src.decode(video=0))
        turns = round(first.rotation / 90) % 4
        scale = min(1, 540 / min(first.width, first.height))
        size = [max(2, int(n * scale) // 2 * 2) for n in (first.width, first.height)]
        time_base = first.time_base
    with av.open(source) as src, av.open(target, "w", options={"movflags": "faststart"}) as out:
        video = src.streams.video[0]
        video.thread_type = "AUTO"
        audio = src.streams.audio[0] if src.streams.audio else None
        vout = out.add_stream("libx264", rate=30, options={"preset": "ultrafast", "crf": "27"})
        vout.width, vout.height = size[::-1] if turns % 2 else size
        vout.pix_fmt = "yuv420p"
        vout.codec_context.time_base = time_base
        aout = out.add_stream("aac", rate=audio.rate) if audio else None
        last = -1
        graph = None
        for frame in src.decode(*[s for s in (video, audio) if s]):
            if isinstance(frame, av.AudioFrame):
                for packet in aout.encode(frame):
                    out.mux(packet)
                continue
            if frame.pts is None or frame.pts <= last:
                continue
            last = pts = frame.pts
            base = frame.time_base
            if graph is None:
                graph = build(video, size, turns)
            graph.push(frame)
            frame = graph.pull()
            frame.pts, frame.time_base = pts, base
            for packet in vout.encode(frame):
                out.mux(packet)
        for stream in (vout, aout):
            if stream:
                for packet in stream.encode():
                    out.mux(packet)


main(sys.argv[1], sys.argv[2])
