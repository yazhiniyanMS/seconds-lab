# Relationships

Relationships are directed, typed edges. They are stored **on the source neuron** (`links:` in its frontmatter),
so a neuron file is self-contained and edits are versioned with it.

## Sources of edges
| Origin | Where it comes from | Editable in the graph UI |
|---|---|---|
| `frontmatter` | `links: [{rel, to, status, created, note}]` | Yes: create, change type, confirm, delete |
| `field` | `people: [...]` → `related_to`; `superseded_by` → `supersedes` | Edit the field |
| `wikilink` | `[[Title]]` or `[[id]]` in the body → `references` | Edit the text |
| `mdlink` | Relative `[text](other.md)` links in documents | Edit the text |

Targets may be ids, titles, file stems or paths; the indexer resolves them to refs (`dst_ref`). Unresolved targets
are kept and reported by Health and by Discover → Knowledge gaps.

## Types
Built-in (open set; any lowercase identifier is valid): related_to, belongs_to, part_of, created_by, collaborates_with,
depends_on, requires, supports, evidence_for, achieves, contradicts, replaces, supersedes, derived_from, located_at,
caused_by, solves, blocks, implemented_in, references, pursues, learned_from.

## Status and trust
`status: proposed` marks unconfirmed relationships (AI- or rule-suggested). They render dashed, are excluded from
graph-distance ranking in search, and can be confirmed in the detail or edge panel. Agents without direct write
permission can only *propose* links (they go to the Memory Inbox).

## Timestamps
Since Milestone 3 every new link records `created`; the timeline shows these as "link" events. Links created
earlier have no timestamp and do not appear in the timeline.
