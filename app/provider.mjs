import { ChatCompletionsCompatibleProvider } from "@future-agi/omega-core";

export function modelFor(run, key) {
  if (run.state.demo)
    return {
      id: "nightshift",
      supports: ["text"],
      async generate(request) {
        const prompt = request.messages.findLast(
          (m) => m.role === "user",
        ).content;
        if (prompt.startsWith("Triage"))
          return {
            content: "1 Compare the local calendar day with the UTC date.",
          };
        return {
          content:
            "The invoice test reads a local day from a UTC timestamp. Use getUTCDate() for the UTC billing contract. Keep the assertion and rerun under UTC and America/Los_Angeles.",
        };
      },
    };
  const provider = new ChatCompletionsCompatibleProvider({
    id: "nightshift",
    model: run.state.model,
    apiKey: key,
    baseUrl: "https://api.tokenrouter.com/v1",
    totalTimeoutMs: 120000,
    defaultMaxOutputTokens: 1800,
    async fetch(url, options) {
      const body = JSON.parse(options.body);
      if (body.model.startsWith("deepseek/"))
        body.thinking = { type: "disabled" };
      const response = await fetch(url, {
        ...options,
        redirect: "error",
        body: JSON.stringify(body),
      });
      run.state.httpStatus = response.status;
      const retry = Number(response.headers.get("retry-after"));
      if (Number.isSafeInteger(retry) && retry > 0)
        run.state.retryAfter = retry;
      run.log("model.http", { status: response.status });
      return response;
    },
  });
  return {
    id: "nightshift",
    supports: ["text"],
    async generate(request) {
      delete run.state.httpStatus;
      delete run.state.retryAfter;
      run.log("model.request", { model: run.state.model });
      const response = await provider.generate(request);
      if (!response.content?.trim()) throw new Error("Empty model response");
      run.log("model.reply", { characters: response.content.length });
      return response;
    },
  };
}
