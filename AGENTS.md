# Recall People

Source unique des consignes du dépôt, pour Codex et pour Claude Code (`CLAUDE.md` importe ce fichier). Le front a ses propres règles dans `frontend/AGENTS.md`.

## Production

Le backend de production tourne en Node sur le VPS via Coolify. Tout déploiement Coolify ou toute autre mutation de la production nécessite une demande explicite.

## Brand name — mandatory

- The app and brand name is **Recall People**: two words, always written together.
- In every user-facing string, translation, notification, email, legal or privacy text, store listing, screenshot, marketing asset, and product-facing assistant response, always write **Recall People**.
- Never shorten the brand to **Recall** alone.
- Internal code identifiers such as `recall-people`, `recallPeople`, database names, package names, and analytics property values may keep their technical form.

## Hook pre-commit

Les conventions de layout et de clavier sont vérifiées par des tests qui lisent les sources
(`frontend/test/sheet-keyboard-config.test.mjs` notamment). Ils ne protègent que s'ils tournent
avant le commit :

```bash
git config core.hooksPath .githooks
```

À relancer dans chaque clone : `core.hooksPath` est une config locale, pas une donnée versionnée.
Le hook lance la suite d'un workspace (`frontend`, `backend`) uniquement si des fichiers de ce
workspace sont indexés — environ une seconde chacune. `--no-verify` reste disponible pour les
commits en cours de route.

## Analytics / PostHog

Recall People est instrumenté avec **PostHog** : analytics produit (events **par utilisateur** : `contact_created`,
`note_created`, etc.), **observabilité IA** (`$ai_generation` sur tous les appels LLM du backend — coût/tokens/latence/erreur),
error tracking. Le session replay et l'autocapture des interactions sont désactivés.
**Avant de modifier une feature user-facing OU un appel LLM, lis [`POSTHOG.md`](./POSTHOG.md)** : il décrit
ce qui est observé (landing / mobile / backend) + la règle — si tu modifies le produit, mets à jour
l'instrumentation (events / `$ai_generation`) **ET** `POSTHOG.md`.

## Qualité d'extraction / Banc d'essai

La route `/api/extract` est couverte par un banc de **20 transcriptions annotées** avec assertions
programmatiques, mesure de rappel, succès de schéma, latence et coût — voir
[`EXTRACTION-BENCH.md`](./EXTRACTION-BENCH.md) (procédure, les 20 cas, métriques de référence
datées, historique des décisions de modèle).

**Avant de toucher à `PROMPT_TEMPLATES` ou à `extractionSchema` dans `backend/src/routes/extract.ts`,
lis-le** : deux régressions silencieuses y sont documentées, et la seconde a coûté 14 % de retries
en production sans qu'aucun test ne la voie.

Deux pièges que le banc a mis au jour, et qui se reproduiront :

- **Jamais d'année en dur dans un exemple de date.** Un exemple figé à 2026 fait créer des rappels
  dans le passé dès que le mois est écoulé. Les exemples se calculent depuis la date du jour
  (`buildDateExamples()`).
- **Le prompt et le schéma Zod sont deux contrats concurrents.** Si le bloc `FORMAT JSON` du prompt
  énumère les champs, il doit les énumérer **tous** : gpt-oss suit le prompt plutôt que le
  `json_schema` et la validation Zod rejette la réponse. `test/prompt-schema-contract.test.mjs`
  garde cet invariant sur les six routes structurées.

Après toute modification du prompt d'extraction, relancer le banc sur le modèle de production et
comparer aux métriques de référence :

```bash
cd backend && MODELS=gpt-oss PROMPTS=prod RUNS=3 \
  npx tsx --env-file=.env --env-file=.dev.vars scripts/ab-extract-models.ts
```

## User-First Data Privacy (SQLite Local + Account Sync)

This app follows a **local-first architecture** with account-based sync for user privacy, continuity, and cross-device usage:

- **User data is stored locally** in SQLite for offline access and fast UX.
- **Each authenticated account has its own local SQLite database** on the device.
- **Account sync stores encrypted user content on the backend**, so users can restore contacts after reinstalling the app or changing phones.
- Multiple accounts may exist on the same phone, but their local databases must stay isolated.
- Logging out must clear auth/session state, not delete the local account database.

When implementing features:
- New user-facing data fields belong in the **local SQLite schema** and in the **account sync payload/schema** when they need to persist across devices.
- Backend sync endpoints may persist encrypted user content, but regular AI/transcription endpoints should still avoid storing private user content unless explicitly required.
- Existing fully local users need migration into their account database and then account sync.

## Compte de test QA

Un compte partagé sert à l'émulateur Android et à la QA, sur la base de dev locale. Ses identifiants sont dans Doppler, jamais dans le dépôt, qui est public :

```bash
doppler secrets get QA_EMAIL --plain -p recall-people-2026 -c dev
doppler secrets get QA_PASSWORD --plain -p recall-people-2026 -c dev
```

- `npm run db:refresh-dev` (dans `backend/`) écrase la base locale : recréer ensuite le compte avec ces identifiants (`POST /auth/register`).
- Garder toujours ce même compte : la synchronisation est côté serveur, ses contacts reviennent après une déconnexion, une réinstallation ou un changement d'appareil.
- Ni contact personnel, ni vraie note, ni donnée de production dans ce compte.

## Téléphone, émulateur et captures

- QA sur l'émulateur : `.claude/skills/qa-emulator/SKILL.md` (démarrage de l'environnement, Metro sur le port 8082, écran « Unable to load script », notifications).
- Téléphone physique, captures App Store sans barre Android, notification réelle, écran Android dans Chrome : [`docs/CAPTURES-ANDROID.md`](./docs/CAPTURES-ANDROID.md).
