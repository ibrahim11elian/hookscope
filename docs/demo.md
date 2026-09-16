# Five-minute demo

1. Run `docker compose up --build` and open `http://localhost:8080`.
2. Create an inbox and copy its capture URL.
3. POST a JSON body to the URL. Keep the dashboard visible and show the event arriving live.
4. Open Body and Headers, then use Signature with a real Stripe or GitHub test secret.
5. Start a local handler and the agent:

   ```bash
   pnpm --filter @hookscope/cli build
   node apps/cli/dist/index.js forward \
     --api http://localhost:8080 \
     --inbox INBOX_ID \
     --token CAPABILITY_TOKEN \
     --to http://localhost:3000/webhooks
   ```

6. Choose “Replay through agent” in the Replays tab and show the outcome without reloading.
7. End with `docs/security.md`: the ingest URL is intentionally open, while every read and replay is
   capability protected.
