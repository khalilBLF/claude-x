# SBOM, VEX, SLSA provenance and signing

> Read when: a customer, auditor or regulator asks for an SBOM; producing or verifying provenance/attestations; signing container images or binaries with Sigstore; writing a deploy-time verification policy; deciding what SLSA level you meet. Verified: 2026-12-21.

## 1. Which format
| Need | Format | Notes |
|---|---|---|
| Security tooling, vulnerability scanning, VEX in the same document | CycloneDX JSON (1.6 widely supported; 1.7 released 2025-10-21, adds CBOM algorithm/curve lists and citations; ECMA-424 2nd edition) | best tool support for scanners |
| Licence compliance, ISO standard asked for by a buyer, Linux Foundation tooling | SPDX 2.3 JSON (ISO/IEC 5962) or SPDX 3.0 | GitHub's dependency graph export and many SCA tools emit SPDX 2.3 |
| Crypto inventory for post-quantum planning | CycloneDX CBOM (see `cryptography-engineering`) | |
| Python wheels carrying their own SBOM | PEP 770 `.dist-info/sboms/` (build backends are adding support) | |
Produce what the consumer asks for; converters exist (`protobom`, `cyclonedx-cli convert`) but lose fields, so prefer native generation.

## 2. Generate from the artefact, per ecosystem
| Artefact | Command | Comment |
|---|---|---|
| Container image | `syft <image>@sha256:<digest> -o cyclonedx-json=sbom.cdx.json` | catalogues OS packages and language deps found in layers |
| Source tree (any) | `syft dir:. -o cyclonedx-json`, `cdxgen -o bom.json .` | includes dev deps unless excluded: filter for a shipping SBOM |
| npm project | `npm sbom --sbom-format cyclonedx --omit dev` | reads the lockfile |
| Python | `cyclonedx-py environment` (installed env) or `cyclonedx-py requirements` | env = what ships |
| Rust | `cargo cyclonedx` | per crate/workspace |
| Go binary | `syft <binary>` (reads embedded build info) | `go version -m <binary>` shows the same data |
| Java | CycloneDX Maven/Gradle plugin | runs in the build |
Rules: one SBOM per released artefact, named after its digest; attach it to the release and/or attest it (`actions/attest@v4` with `sbom-path`); include component purls (`pkg:npm/…`), hashes, and the tool version that generated it.

## 3. VEX: say what does not affect you
- VEX documents state per vulnerability per product: `not_affected` (with a justification such as `vulnerable_code_not_in_execute_path`), `affected`, `fixed`, `under_investigation`.
- Formats: OpenVEX, CycloneDX VEX (inside or beside the BOM), CSAF VEX (common for vendors).
- Scanners consume them (`grype --vex`, `trivy --vex`, osv-scanner via SBOM annotations) so accepted findings stop paging people. Every `not_affected` needs a reason a reviewer can check and a review date.

## 4. SLSA in practice (spec v1.2, 2025-11-24)
SLSA v1.2 keeps the Build track and adds a Source track (authoring, review, management of source); Build Environment and Dependency tracks are in development.

| Build level | Meaning | How you get it |
|---|---|---|
| L1 | provenance exists (who built what from which source) | any generated provenance document |
| L2 | provenance signed by a hosted build platform | GitHub artifact attestations, npm/PyPI provenance from trusted publishing, GitLab SLSA provenance |
| L3 | hardened build: provenance cannot be forged by the build's own steps, runs isolated | build in a reusable workflow the caller cannot modify (GitHub's attestations + isolated reusable workflow), `slsa-github-generator`, Tekton Chains with isolation |
Expert view: L2 is cheap and catches "artefact not built by our CI"; L3 matters when an attacker can run code inside your build (poisoned dependency, compromised action). Source track controls (required review, branch protection, signed or verified commits, retained history) cover "malicious commit merged". Neither proves the code is benign.

## 5. Signing and verification with Sigstore
**Keyless (default).** CI requests an OIDC token, Fulcio issues a short-lived certificate binding the workflow identity, the signature and certificate are logged in Rekor; cosign 3.x writes Sigstore bundles by default.
```bash
cosign sign --yes ghcr.io/acme/api@sha256:<digest>          # in CI with id-token: write
cosign verify ghcr.io/acme/api@sha256:<digest> \
  --certificate-identity https://github.com/acme/api/.github/workflows/release.yml@refs/tags/v1.4.0 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation --type cyclonedx <same identity flags> ghcr.io/acme/api@sha256:<digest>
```
- Pin the identity to the workflow path and, when you can, the ref pattern (`--certificate-identity-regexp '^https://github.com/acme/api/\.github/workflows/release\.yml@refs/tags/v'` is acceptable; `.*` is not).
- Never verify with `--insecure-ignore-tlog` or `--insecure-ignore-sct` outside an air-gapped setup that has its own transparency evidence.
- Sign digests, not tags. A tag pushed after signing points elsewhere.
**GitHub artifact attestations.** `actions/attest@v4` (permissions `id-token: write`, `attestations: write`, `contents: read`, plus `packages: write` for images); verify with `gh attestation verify <file> -R owner/repo` or `oci://ghcr.io/owner/image:tag`; available on public repos for all plans and on private/internal repos with GitHub Enterprise Cloud. Immutable releases (GA 2025-10-28) add release attestations in Sigstore bundle format and lock tags and assets.
**Key-based.** For air-gapped consumers: `cosign generate-key-pair --kms <provider-uri>` so the private key never leaves KMS; publish the public key out of band; rotate with overlap.

## 6. Enforce at deploy, not just at build
- Kubernetes: Sigstore policy-controller (`ClusterImagePolicy` with keyless identity and issuer) or Kyverno `verifyImages` (also `mutateDigest: true` to pin tags to digests on admission). Start in audit/warn mode, then enforce per namespace.
- Non-k8s: the deploy script runs `cosign verify` / `gh attestation verify` and refuses on failure; the deploy uses the verified digest, not a re-pulled tag.
- Package consumers: `npm audit signatures` in CI; PyPI shows attestations on the release page (verification tooling: `pypi-attestations`); a release that suddenly lacks provenance is a signal (pnpm `trustPolicy: no-downgrade` automates this for npm).

## 7. What attestations do not prove
From PyPI's own security model, and true for every registry: an attestation proves *where* an artefact was built and that it was not modified after; it does not prove the code is safe, it does not detect tampering before the build, and Fulcio remains a trusted party (made auditable by transparency logs). A new publisher identity on an old package is a reason to investigate. The limit is no longer theoretical: on 2026-05-11 the malicious `@tanstack/*` versions shipped with valid Sigstore-backed SLSA Build L3 provenance, because the attacker used the project's own release workflow (fork code via `pull_request_target`, poisoned Actions cache, OIDC token read from the runner). `trustPolicy: no-downgrade` passes in that case; a release-age gate and behaviour analysis do not. Verify the *workflow and ref* in the identity (`--signer-workflow`, exact `--certificate-identity`), and treat an out-of-band publish (no matching release tag or changelog) as suspicious even when signed.

## 8. Minimal release recipe (container)
1. Build with BuildKit, push, capture the digest.
2. `syft` the digest -> CycloneDX; scan it; fail on policy.
3. `actions/attest@v4` provenance (subject digest) and SBOM attestation (`sbom-path`), `push-to-registry: true`.
4. `cosign sign` the digest if consumers use cosign policies.
5. Deploy by digest; admission verifies identity + issuer; store SBOM with the release.

## Sources
- SLSA v1.2: https://slsa.dev/blog/2025/11/announce-slsa-v1.2 ; CycloneDX 1.7: https://cyclonedx.org/news/cyclonedx-v1.7-released
- GitHub artifact attestations: https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations ; actions/attest releases (v4 consolidates attest-build-provenance and attest-sbom): https://github.com/actions/attest/releases
- cosign 3.0: https://blog.sigstore.dev/cosign-3-0-available/ ; PyPI attestation security model: https://docs.pypi.org/attestations/security-model/
- TanStack provenance case: https://snyk.io/blog/tanstack-npm-packages-compromised
