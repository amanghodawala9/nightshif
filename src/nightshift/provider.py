import asyncio
import getpass
import os
import sys
import tempfile
from pathlib import Path

from langchain_openai import ChatOpenAI
from langsmith import tracing_context
from openai import APIConnectionError, APIStatusError, OpenAI, OpenAIError

BASE_URL = "https://api.tokenrouter.com/v1"
TOKEN_FILE = Path.home() / ".config/nightshift/token"


class Unavailable(Exception):
    def __init__(self, reason, retry=True, delay=0):
        super().__init__(reason)
        self.retry = retry
        self.delay = delay


def token():
    key = os.getenv("TOKENROUTER_API_KEY")
    if not key and TOKEN_FILE.exists():
        if TOKEN_FILE.stat().st_mode & 0o077:
            raise ValueError(f"Restrict the key file with chmod 600 {TOKEN_FILE}")
        key = TOKEN_FILE.read_text().strip()
    if not key:
        raise ValueError(
            "Set TOKENROUTER_API_KEY or configure ~/.config/nightshift/token."
        )
    return key


def configure():
    if not sys.stdin.isatty():
        raise ValueError("Run configure from an interactive terminal.")
    key = getpass.getpass("New TokenRouter key (hidden): ").strip()
    if not key or not key.isascii() or not key.isprintable() or " " in key:
        raise ValueError("Expected a non-empty API key.")
    TOKEN_FILE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=TOKEN_FILE.parent, delete=False) as f:
        f.write(key + "\n")
    os.replace(f.name, TOKEN_FILE)
    print(f"Key saved to {TOKEN_FILE}")


def models():
    try:
        with OpenAI(
            base_url=BASE_URL, api_key=token(), timeout=25, max_retries=0
        ) as client:
            return sorted(m.id for m in client.models.list().data)
    except OpenAIError as error:
        raise ValueError(
            f"TokenRouter catalog unavailable ({type(error).__name__})."
        ) from None


class TokenRouter:
    def __init__(self, model):
        extra = {"max_tokens": 4096}
        if model.startswith("deepseek/"):
            extra["thinking"] = {"type": "disabled"}
        self.llm = ChatOpenAI(
            model=model,
            base_url=BASE_URL,
            api_key=token(),
            temperature=0.2,
            timeout=150,
            max_retries=0,
            extra_body=extra,
        )

    async def __call__(self, system, prompt, timeout):
        try:
            with tracing_context(enabled=False):
                result = await asyncio.wait_for(
                    self.llm.ainvoke(
                        [("system", system), ("human", prompt)],
                        response_format={"type": "json_object"},
                    ),
                    timeout,
                )
        except APIStatusError as e:
            code = e.status_code
            wait = e.response.headers.get("retry-after", "")
            raise Unavailable(
                f"TokenRouter HTTP {code}",
                code in (408, 409, 425, 429) or code >= 500,
                int(wait) if wait.isdigit() else 0,
            ) from None
        except (APIConnectionError, TimeoutError):
            raise Unavailable("Connection or request timeout") from None
        except Exception as e:  # noqa: BLE001
            # Provider exceptions can include the request body or headers.
            raise Unavailable(f"Provider failure ({type(e).__name__})", False) from None
        return result.content, result.usage_metadata or {}
