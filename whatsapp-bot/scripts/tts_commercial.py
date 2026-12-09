"""
Gera narração neural em Português do Brasil (edge-tts) cena a cena com timestamps
por palavra/frase para sincronia milimétrica de vídeo e legendas estilo TikTok/Reels.
Uso: python tts_commercial.py <input_scenes.json> <output_dir>
"""
import asyncio
import json
import os
import sys
import edge_tts


async def synthesize_scene(scene: dict, out_dir: str, voice: str, rate: str, pitch: str) -> dict:
    scene_id = scene["id"]
    text = scene["speech"]
    mp3_path = os.path.join(out_dir, f"{scene_id}.mp3")

    communicate = edge_tts.Communicate(
        text=text,
        voice=voice,
        rate=rate,
        pitch=pitch,
        boundary="WordBoundary",
    )

    words = []
    with open(mp3_path, "wb") as audio_file:
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                audio_file.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start_sec = chunk["offset"] / 10_000_000.0
                dur_sec = chunk["duration"] / 10_000_000.0
                words.append({
                    "text": chunk["text"],
                    "start": round(start_sec, 3),
                    "end": round(start_sec + dur_sec, 3),
                })

    return {
        "id": scene_id,
        "audioPath": mp3_path,
        "words": words,
    }


async def main():
    if len(sys.argv) < 3:
        print("Uso: python tts_commercial.py <scenes.json> <out_dir>", file=sys.stderr)
        sys.exit(1)

    scenes_json = sys.argv[1]
    out_dir = sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)

    with open(scenes_json, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    default_voice = cfg.get("voice", "pt-BR-AntonioNeural")
    default_rate = cfg.get("rate", "+12%")
    default_pitch = cfg.get("pitch", "+6Hz")
    scenes = cfg.get("scenes", [])

    results = await asyncio.gather(
        *(
            synthesize_scene(
                sc,
                out_dir,
                sc.get("voice", default_voice),
                sc.get("rate", default_rate),
                sc.get("pitch", default_pitch),
            )
            for sc in scenes
        )
    )

    manifest_path = os.path.join(out_dir, "tts_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump({"voice": default_voice, "scenes": list(results)}, f, ensure_ascii=False, indent=2)

    print(json.dumps({"ok": True, "manifest": manifest_path, "count": len(results)}))


if __name__ == "__main__":
    asyncio.run(main())
