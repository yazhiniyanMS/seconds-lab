# UX audit and simplification (2026-12-02)

Method: read every view and label, then used the app (browser pane and native window) as a first-time user on an empty vault. Findings are about *this* app, not generic advice.

## Problems found → what changed
| Problem | Change |
|---|---|
| 24 sidebar items in 6 groups (Workspace, Personal, Engineering, System…), technical groups like “Engineering” | 6 plain groups — **Home** (Home, Inbox, Search), **Your space** (Memories, Projects, Tasks, Goals, People), **Personal** (Health, Learning, Daily Review), **Tools** (AI Assistant, Documents, Research, AI Connections), **System** (Sync & Devices, Help & Tutorials, Settings), **Advanced** (Graph, Sessions, Manuals, Connection Activity, Memory Maintenance). Groups collapse; Advanced is hidden until “Show advanced”; Pinned and Recent groups; hidden pages stay reachable by link and ⌘K |
| Jargon: “Search & Context”, “Knowledge”, “Memory inbox”, “Agent Activity”, “Memory health”, “MCP Agents/Server”, “AI Providers” | Search · Memories · Inbox · Connection Activity · Memory Maintenance · Coding Agents · Agent Connections · Connect AI. Settings: “Context presets” → “AI context size”, “Ranking weights” → “Search ranking”. Technical text moved into explanations/advanced |
| AI Connections showed 8 tabs of protocol detail to everyone | Basic shows 3 tabs (Connect AI, AI Assistant, Coding Agents); Advanced adds Agent Connections, Permissions, Connection Activity, Troubleshooting, API access |
| Settings exposed embedding models, ranking weights, config files to everyone | Hidden in Basic with a one-click “Show advanced settings”; Interface mode switch added |
| Empty pages with one grey line | Every module has a purposeful empty state (what it is, why, primary action that opens the real creation flow, “learn how” link): Memories, Projects, Tasks, Goals, People, Health, Learning, Research, Inbox, Connect AI |
| No explanation of unfamiliar concepts | Contextual “learn more” link + a collapsed question under the header on Memories, Connect AI, Assistant, Inbox, Sync, Health, Goals, Graph… |
| No help of any kind; no first-run guidance | Help & Tutorials (searchable), toolbar Help menu, first-launch welcome (tour or explore), 7 interactive tutorials, getting-started checklist on Home |
| Old welcome text on an empty Home mentioned MCP and CLI commands | Replaced by plain language |

## Remaining friction (not fixed)
* Advanced pages still use technical wording inside them (Graph, Sessions, MCP tabs) — by design, behind “Show advanced”.
* Memories → Files/Memories toggle and the Documents entry share one screen; some people will not notice the difference.
* The Inbox/Assistant flows are learnable but have several steps; the tutorials cover them.
