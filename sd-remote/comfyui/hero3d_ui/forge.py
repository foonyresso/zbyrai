"""Якщо поруч запущений Forge, перед 3D його можна закрити: разом їм не вистачає пам’яті."""
import asyncio

import aiohttp
import psutil
from aiohttp import web

from server import PromptServer

routes = PromptServer.instance.routes


def from_page(request):
    return request.remote in ("127.0.0.1", "::1") and request.headers.get("X-Hero3D") == "1"


@routes.get("/3d/api/gen/forge")
async def forge_status(request):
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=3)) as session:
            async with session.get("http://127.0.0.1:7860/sdapi/v1/progress?skip_current_image=true") as r:
                live = await r.json()
    except (aiohttp.ClientError, asyncio.TimeoutError):
        return web.json_response({"up": False})
    return web.json_response({"up": True, "busy": live["state"]["job_count"] > 0})


@routes.post("/3d/api/gen/close-forge")
async def close_forge(request):
    if not from_page(request):
        return web.Response(status=403)
    for c in psutil.net_connections("tcp"):
        if c.status == psutil.CONN_LISTEN and c.laddr.port == 7860:
            process = psutil.Process(c.pid)
            if "launch.py" in process.cmdline():
                process.kill()
                process.wait(30)
                return web.json_response({"closed": True})
    return web.json_response({"closed": False})
