# Personal data in AI and LLM features

> Read when: a feature sends user or customer data to an LLM or embedding API, builds RAG over user documents, stores chat transcripts or agent "memory", logs prompts in an LLM observability tool, fine-tunes on user data, or lets a model make or shape decisions about people; EU AI Act transparency, California ADMT rules. Mechanics of prompts, RAG and agents live in `../ai-llm-apps/MODULE.md`, `../rag-systems/MODULE.md`, `../ai-agents-orchestration/MODULE.md`; self-hosted models in `../local-llm-inference/MODULE.md`. Engineering guidance, not legal advice. Verified: 2026-12-21.

## 1. Where personal data goes in an LLM feature
Draw this before writing code; every box is a store with retention, access and erasure duties.

| Hop | Typical leak | Control |
|---|---|---|
| Prompt assembly | Whole customer record pasted "for context" | Field allowlist per use case; ids instead of names |
| Provider API | Provider retention, abuse monitoring, training on inputs | Contract/DPA, region, retention and training terms checked per account; zero-retention options where offered |
| Prompt cache / response cache | Cached prompts keyed by content outlive the user | TTL, tenant/user-scoped keys, include in erasure |
| LLM tracing (Langfuse, vendor APM, OTel GenAI spans) | Full prompts and outputs in a third tool, kept 90+ days | Mask or hash content fields, shorter retention, access by role |
| Vector store | Chunks of personal text + embeddings with no owner metadata | `subject_id`/`tenant_id`/`source_id` on every chunk |
| Agent memory | "Remembers" facts about the user indefinitely | User-visible memory, edit/delete, retention cap |
| Fine-tune and eval sets | Production conversations copied into training files | Lineage table, consent/basis, exclusion lists, no children's or special-category data |
| Tool calls | Model sends data to a URL or email chosen by injected text | Tool allowlists, egress control, human approval for outbound sends |

## 2. Contracts and transfers
- An LLM API provider processing your users' data is a processor (GDPR art. 28; Algeria 18-07 art. 39): contract, sub-processors, region, retention, breach terms. If the provider reuses inputs for its own training it acts for itself: that needs its own basis and usually a different product tier; check before launch, not after.
- Algerian users' data to a foreign API is a cross-border transfer (18-07 art. 44): ANPDP authorization before go-live, or keep the processing local (self-hosted model, Algerian hosting). See `algeria-18-07.md`.
- EU users' data to a non-EU provider: transfer mechanism and transfer assessment as for any processor (`gdpr-engineering.md`).
- Record the provider, model, region and retention setting per feature in the data inventory; a model swap is a processor change.

## 3. Minimise before the prompt
- Send the fields the task needs: summarising a support ticket needs the ticket text, not the customer's address, phone and order history.
- Pseudonymise identifiers in the prompt (`[CUSTOMER_1]`, `[EMAIL_1]`) with a per-request mapping kept server-side, re-identify in the output. Detection: rule-based for structured ids (emails, phones, national ids) plus an NER detector (for example Microsoft Presidio) for names in free text; test it on Arabic and French text before trusting it.
- Pseudonymised data is still personal data (GDPR recital 26): this reduces exposure, it does not remove obligations.
- Never put secrets, passwords, full card numbers or health/biometric data in prompts unless the feature is about them and the provider terms cover it.

## 4. RAG and embeddings over personal data
- Embeddings derived from personal text are personal data: they can be inverted or linked back. Treat the vector store like the source table.
- Store owner metadata on every chunk (`tenant_id`, `subject_id`, `source_id`, `created_at`, `retention_class`) so erasure is `DELETE WHERE subject_id = ?` and retention is a scheduled filter, not a re-index of everything.
- Erasure must hit the source document, chunk text, vectors, rerank/result caches, and backups/snapshots of the vector DB (or their expiry window).
- Filter by tenant and permission inside the retrieval query, never after: a post-filter leaks through top-k counts, timing and summaries (probe `tenant-filter-after-retrieval` in `rag-systems`).
- Re-embedding after a model change copies everything again: delete the old collection, do not keep it "for rollback" indefinitely.

## 5. Transcripts, memory and logs
- Chat transcripts are user content with personal data: retention class, export (DSAR), deletion, and access logging like messages.
- "Memory" features: show the user what is remembered, let them delete items, cap retention, and exclude special categories by default.
- LLM observability: log token counts, latency, model, prompt template id and a content hash; log full content only in a sampled, short-retention, access-restricted store.
- Training on production conversations: written purpose and basis, opt-out honoured at collection time, lineage so you can exclude a person later. A model cannot reliably forget: exclusion before training is the only real erasure.

## 6. Decisions about people
- GDPR art. 22: a decision based solely on automated processing with legal or similarly significant effect (credit, hiring, account termination, pricing that excludes) needs a basis in art. 22(2), human review on request, and meaningful information about the logic. Engineering: a review queue, reason codes stored with each decision, an appeal path.
- California CCPA regulations (approved 2025): automated decision-making technology (ADMT) obligations apply from 2027-01-01 (pre-use notice, opt-out or appeal, access to information about the decision for significant decisions); risk assessments are required since 2026-01-01 with attestations due 2028-04-01; cybersecurity audit certifications from 2028-04-01 (largest businesses) to 2030-04-01. See `us-state-privacy-gpc.md`.
- Keep the model version, prompt template version, inputs (or their hash) and output for every significant decision: you will need them to answer a complaint months later.

## 7. EU AI Act dates after the Digital Omnibus (verified 2026-12)
The Digital Omnibus on AI (Regulation (EU) 2026/1744) entered into force on 2026-07-27.

| Obligation | Applies from | Engineering task |
|---|---|---|
| Art. 50 transparency (users told they are interacting with an AI system; deep-fake disclosure) | 2026-08-02 | Visible disclosure in chat UIs and voice bots; label generated media |
| Art. 50(2) machine-readable marking of generated content | Systems placed on the market before 2026-08-02: 2026-12-02; newer systems: from placement | Watermark/metadata (e.g. C2PA manifests) on generated images, audio, video, text where required |
| Annex III stand-alone high-risk systems (e.g. employment, education, credit scoring) | 2027-12-02 | Risk management, logging, human oversight, data governance documentation |
| Annex I high-risk (safety components of regulated products) | 2028-08-02 | Same, through product conformity |
| AI literacy (art. 4) | Now a duty to take measures supporting staff literacy | Training records |
Classify each feature (prohibited / high-risk / transparency / minimal) in the inventory and re-check when the use changes, not only the model.

## 8. DPIA triggers for AI features
Run a DPIA (GDPR art. 35) before launch when two or more apply: new technology at scale, profiling or scoring, special-category or children's data, systematic monitoring, data matching across sources, decisions with significant effect. The DPIA output that engineers own: the data-flow diagram from section 1, the minimisation choices, retention per store, and the tests below.

## 9. Tests
| Check | How |
|---|---|
| No raw PII in prompts | Unit test the prompt builder with a fixture user: assert emails/phones/national ids absent or tokenised |
| Erasure reaches vectors | Create a user with documents, erase, assert zero chunks/vectors with that `subject_id` and no cache hit |
| Tenant isolation | Query as tenant A for tenant B's unique phrase: zero results, also in counts |
| Trace masking | Run the feature with tracing on; grep the trace export for fixture emails |
| Disclosure | E2E: AI chat shows the AI notice before the first message |
| Probe | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain privacy-compliance` flags PII interpolated into prompts |

## Sources
- EU AI Omnibus in force (Regulation (EU) 2026/1744, dates): https://www.whitecase.com/insight-alert/eu-ai-omnibus-enters-force-amending-ai-act
- California CPPA finalized regulations (ADMT, risk assessments, audits): https://www.cppa.ca.gov/announcements/2025/20250923.html
- GDPR text (arts. 22, 28, 35, recital 26): https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32016R0679
- Regulation (EU) 2026/1744, official text: https://eur-lex.europa.eu/eli/reg/2026/1744/oj
