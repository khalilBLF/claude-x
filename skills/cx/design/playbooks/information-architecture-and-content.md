# Information Architecture and Content

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks.

## 4. Information architecture and content design

### 4.1 Structure from user questions

- Define top tasks and top-level navigation from user goals, not internal org charts.
- Group by meaningful relationship and familiar language.
- Use progressive disclosure for secondary complexity; do not hide essential information behind unnecessary interactions.
- Keep location and state visible: users should know where they are, what changed, and what happens next.
- Maintain a clear primary action per view or step. Secondary actions must not visually compete without reason.
- Use familiar conventions when they reduce learning cost; do not reinvent navigation, form controls, or data patterns merely for novelty.

### 4.2 Content hierarchy

- Write real content before final layout. Use content length and data shape to test the design.
- The first viewport should answer the questions relevant to that surface: what is this, who is it for, why should I trust it, and what should I do next?
- Headings describe the content that follows. Avoid headings that are only slogans.
- Buttons use concrete action language, e.g. “Create workspace”, “Save changes”, “Download report”. Keep labels consistent through the flow.
- Explain unfamiliar terms at the point of use. Avoid internal jargon unless the user audience genuinely uses it.
- Never use placeholder content as final content. If copy is not supplied, write clearly marked proposed copy and do not invent facts.

### 4.3 Forms and transactional content

- Ask only for information needed at this moment. Explain why sensitive or unusual information is requested.
- Use the correct input type, `autocomplete`, `inputmode`, and native control where appropriate.
- Provide persistent visible labels; placeholders are examples, not labels.
- Explain format requirements before submission; do not make users infer them from an error.
- Validate at a helpful moment. Preserve valid input on error.
- Show both an error summary and local field messages for complex or multi-field forms; link the summary to invalid fields and move focus appropriately.
- State the consequences of payments, bookings, deletion, publishing, or irreversible changes before commitment.
- Show a durable confirmation and a clear next step after successful completion.
