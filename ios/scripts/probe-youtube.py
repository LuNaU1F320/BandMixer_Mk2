"""Compare runner access to the public player API; never log cookies or media URLs."""
import json
import re
import urllib.request

def fetch(url, body=None, headers=None):
    request = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), headers=headers or {})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read().decode()

video_id = "jNQXAC9IVRw"
html = fetch(f"https://youtube.com/watch?v={video_id}&bpctr=9999999999&has_verified=1", headers={"User-Agent": "Mozilla/5.0", "Accept-Language": "en-US,en"})
configs = []
for match in re.finditer(r"ytcfg\.set\s*\(\s*(?={)", html):
    try:
        config, _ = json.JSONDecoder().raw_decode(html[match.end():])
        configs.append(config)
    except ValueError:
        pass
visitor = next((c.get("VISITOR_DATA") or c.get("INNERTUBE_CONTEXT", {}).get("client", {}).get("visitorData") for c in configs if c.get("VISITOR_DATA") or c.get("INNERTUBE_CONTEXT", {}).get("client", {}).get("visitorData")), "")
agent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"
client = {"clientName": "VISIONOS", "clientVersion": "1.02", "deviceMake": "Apple", "deviceModel": "RealityDevice17,1", "osName": "visionOS", "osVersion": "26.5.23O471"}
body = {"context": {"client": client}, "videoId": video_id, "contentCheckOk": True, "racyCheckOk": True, "playbackContext": {"contentPlaybackContext": {"html5Preference": "HTML5_PREF_WANTS"}}}
reply = json.loads(fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", body, {"Content-Type": "application/json", "User-Agent": agent, "Origin": "https://www.youtube.com", "X-Youtube-Client-Name": "101", "X-Youtube-Client-Version": "1.02", "X-Goog-Visitor-Id": visitor}))
status = reply.get("playabilityStatus", {})
print(json.dumps({"probe": "YouTubeKit-compatible public player request", "visitorPresent": bool(visitor), "status": status.get("status"), "reason": status.get("reason"), "matchingVideo": reply.get("videoDetails", {}).get("videoId") == video_id, "audioFormats": sum(f.get("mimeType", "").startswith("audio/") for f in reply.get("streamingData", {}).get("adaptiveFormats", []))}))
