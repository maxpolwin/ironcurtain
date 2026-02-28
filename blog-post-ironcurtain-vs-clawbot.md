# IronCurtain: A Different Philosophy for Securing AI Agents

Tools like OpenClaw (formerly Clawbot) have shown what's possible when you give an LLM the ability to execute real commands and integrate with external services. They've also shown what can go wrong. Over 1,000 exposed servers were found by researchers, prompt injection attacks extracted credentials in minutes, and a supply chain attack reached developers in seven countries.

IronCurtain takes a fundamentally different approach. Rather than building an agent and bolting on security, IronCurtain starts with a security kernel and builds the agent around it.

## The Trusted Process: Security as Architecture, Not Afterthought

In OpenClaw, the agent has broad permissions and a sandbox limits where it can act. But as Snyk's research team pointed out, a sandbox doesn't prevent the agent from abusing the access it *does* have. The sandbox restricts where the agent can act, but not *what* it does within those boundaries.

IronCurtain inverts this. Every tool call passes through a Trusted Process before reaching any MCP server. This proxy evaluates each call against a compiled policy with three outcomes: allow, deny, or escalate to a human. The default is deny. No matching rule means blocked.

The policy engine runs two phases. First, hardcoded structural checks catch dangerous patterns: writing to configuration files, escaping the sandbox via symlinks, modifying audit logs. Second, compiled rules evaluate domain-specific decisions like whether a git force-push should be allowed.

OpenClaw relies on the agent respecting its permission boundaries. IronCurtain assumes the agent will try to exceed them.

## Policy Compilation: From Constitution to Code

OpenClaw uses runtime permission checks. You configure what each skill can do, whitelist approved commands, and blacklist dangerous operations. This works until you forget to blacklist something, or until a new tool introduces an unexpected interaction.

IronCurtain takes a different path. You write a constitution, a natural language document describing your security principles. An offline pipeline then compiles this into machine-evaluable policy rules with content-hash caching. The compilation step uses an LLM to translate human intent into structured rules, generates ground-truth test scenarios, and verifies the rules against those scenarios before they're deployed.

This means security policy changes are versioned, testable, and auditable. You can run `ironcurtain compile-policy` and see exactly what rules will be enforced before starting a session.

## Local LLM Support: Privacy Without Compromise

One of IronCurtain's newest features is native support for local LLMs through Ollama. Set your agent model to `ollama:llama3.2` and the system routes inference to your local hardware. No API calls, no data leaving your machine, no per-token costs.

But local models have limitations. They can struggle with complex multi-step reasoning, long context windows, or sophisticated tool use. IronCurtain handles this with a fallback model wrapper that implements a circuit-breaker pattern. Every call first tries the local model. If it fails, whether from a timeout, connection error, or malformed output, the call automatically retries against a cloud model like Claude. After too many consecutive local failures, the circuit breaker trips and routes directly to the cloud for the rest of the session.

This gives you the privacy and cost benefits of local inference for straightforward tasks, with the reliability of cloud models as a safety net. OpenClaw doesn't offer this kind of hybrid routing.

## File Access: Sandboxed by Design

Both IronCurtain and OpenClaw sandbox file operations, but the mechanisms differ. OpenClaw restricts filesystem access at the skill level. IronCurtain creates a per-session sandbox directory and enforces containment at the policy engine level with symlink-aware path resolution.

Every file the agent creates lands in `~/.ironcurtain/sessions/{sessionId}/sandbox/`. You can browse, copy, or edit these files directly. The policy engine auto-allows reads and writes within the sandbox but blocks any attempt to reach outside it, even through symlink chains or path traversal sequences like `../../../etc/passwd`. Protected paths like configuration files and audit logs are hardcoded as off-limits, immune to policy override.

The practical result: the agent can create files for you, and you access them at a predictable path on your filesystem. No extraction step, no special commands.

## No Exposed Attack Surface

OpenClaw's architecture exposes network endpoints. This is what led to the discovery of over a thousand exposed servers. IronCurtain runs as a local process. In Docker Agent Mode, it launches containers with `--network=none` and communicates via Unix domain sockets mounted from the host. Real API keys never enter the container. Fake sentinel keys are swapped host-side by a MITM proxy.

There is no listening port. There is no web interface. There is no attack surface for remote exploitation.

## The Cost of Security

IronCurtain has trade-offs. Policy compilation adds an offline step. Default-deny means new tools need explicit rules. The Trusted Process adds latency to every tool call. These are deliberate choices for scenarios where the cost of a security failure exceeds the cost of setup.

OpenClaw showed the world what AI agents can do. IronCurtain focuses on making sure they only do what you intended.

---

*IronCurtain is an open-source project. Try it at [github.com/maxpolwin/ironcurtain](https://github.com/maxpolwin/ironcurtain).*
