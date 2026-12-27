import { useEffect, useRef, useState } from "react";
import { ShieldCheck, KeyRound } from "lucide-react";
import { type RecordData as Obj } from "./api";
import { need } from "../cloud/client";

const choices: Record<string, string[]> = {
  openai: ["OpenAI", "gpt-4.1-mini", "gpt-4.1-nano"],
  gemini: ["Google Gemini", "gemini-2.5-flash"],
  deepseek: ["DeepSeek", "deepseek-flash"],
  kimi: ["Moonshot Kimi", "kimi-k3.1-pro"],
  muse: ["Meta Muse", "muse-spark-1.3"],
  openrouter: ["OpenRouter", ""],
  compatible: ["Custom endpoint", ""],
};
export function providerName(id: string) {
  return choices[id]?.[0] || id || "OpenAI";
}
export function Models({
  feed,
  id,
  perform,
  busy,
}: {
  feed?: Obj;
  id: string;
  perform: (op: string, p: Obj) => Promise<void>;
  busy: boolean;
}) {
  const [vendor, set] = useState(feed?.provider || "openai");
  const [custom, show] = useState<string | null>();
  const [status, setStatus] = useState("");
  useEffect(() => {
    let current = true;
    need()
      .functions.invoke("case-assistant", { body: { op: "providers", cid: id } })
      .then(({ data, error }) => {
        if (current) {
          show(data?.compatible || null);
          setStatus(error ? "Could not read custom model settings." : "");
        }
      })
      .catch(() => {
        if (current) setStatus("Could not reach the model service.");
      });
    return () => {
      current = false;
    };
  }, [id]);
  const saved = feed?.connections?.find((c: Obj) => c.provider === vendor);
  const options = choices[vendor];
  const [error, fail] = useState("");
  const field = useRef<HTMLInputElement>(null);
  return (
    <form
      className="model-settings stack"
      key={vendor}
      onSubmit={async (e) => {
        e.preventDefault();
        fail("");
        const d = new FormData(e.currentTarget);
        const key = field.current!.value.trim();
        field.current!.value = "";
        const model = String(d.get("model") || "").trim();
        const input_rate = d.get("input_rate") || null,
          output_rate = d.get("output_rate") || null;
        if (!!input_rate !== !!output_rate) return fail("Fill both rates or leave both blank.");
        if (!/^[a-zA-Z0-9][a-zA-Z0-9.:_\/@+-]{0,149}$/.test(model))
          return fail("Use the model ID from your provider.");
        await perform("key", { provider: vendor, model, key: key || undefined, input_rate, output_rate });
      }}
    >
      <div className="row between wrap">
        <h2>Model connections</h2>
        <small>Personal · All your cases</small>
      </div>
      <div className="model-grid">
        <label>
          Provider
          <select
            aria-label="Provider"
            value={vendor}
            disabled={busy}
            onChange={(e) => {
              set(e.target.value);
              fail("");
            }}
          >
            {Object.entries(choices).map(([k, [name]]) => (
              <option key={k} value={k}>
                {name}
                {feed?.connections?.some((v: Obj) => v.provider === k) ? " · saved" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          Model ID
          <input
            name="model"
            list="model-options"
            maxLength={150}
            required
            defaultValue={saved?.model || options[1]}
            autoComplete="off"
            placeholder={vendor === "openrouter" ? "organization/model" : "Provider model ID"}
          />
        </label>
      </div>
      <datalist id="model-options">
        {options
          .slice(1)
          .filter(Boolean)
          .map((o) => (
            <option key={o} value={o} />
          ))}
      </datalist>
      {vendor === "compatible" && (
        <p>
          {custom
            ? "Configured destination · " + custom
            : status ||
              "A project administrator must configure CASEFILE_MODEL_URL in Edge secrets for this option."}
        </p>
      )}
      <label>
        Personal API key
        <input
          type="password"
          autoComplete="off"
          ref={field}
          minLength={8}
          maxLength={1024}
          required={!saved || (vendor === "compatible" && saved.endpoint !== custom)}
          placeholder={
            saved ? "Saved ••••" + saved.last4 + " · Leave blank to reuse" : "Enter the provider API key"
          }
        />
      </label>
      <details>
        <summary>Estimated cost · USD per million tokens</summary>
        <div className="model-grid">
          <label>
            Input rate
            <input
              name="input_rate"
              type="number"
              min="0"
              max="10000"
              step="0.000001"
              defaultValue={saved?.input ?? ""}
            />
          </label>
          <label>
            Output rate
            <input
              name="output_rate"
              type="number"
              min="0"
              max="10000"
              step="0.000001"
              defaultValue={saved?.output ?? ""}
            />
          </label>
        </div>
        <small>
          Enter your contracted rates. Blank rates show “Unpriced” unless the model has a built-in estimate.
        </small>
      </details>
      <small>
        <ShieldCheck /> Keys are kept in Vault. Sending a question shares the selected records, reviews and
        follow-up with {providerName(vendor)}. The model must accept chat completions and return structured
        JSON.
      </small>
      {error && <p className="fault">{error}</p>}
      <div className="row wrap">
        <button className="primary" disabled={busy || (vendor === "compatible" && !custom)}>
          <KeyRound />
          {saved ? "Use this model" : "Save model"}
        </button>
        {saved && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void perform("disconnect", { provider: vendor })}
          >
            Disconnect and cancel this provider’s pending tasks
          </button>
        )}
      </div>
    </form>
  );
}
