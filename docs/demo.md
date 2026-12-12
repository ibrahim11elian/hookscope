# Five-minute demo

1. Run `docker compose up --build` and open `http://localhost:8080`.
2. Create an inbox and copy its capture URL.
3. POST a JSON body to the URL. Keep the dashboard visible and show the event arriving live.
4. Open Raw, Body and Headers, then use Signature with a real Stripe or GitHub test secret.
5. Start a local handler and the agent:

   ```bash
   pnpm --filter '@hookscope/cli...' build
   alias hookscope="node $PWD/apps/cli/dist/index.js"
   read -rs HOOKSCOPE_TOKEN && export HOOKSCOPE_TOKEN
   hookscope forward --api http://localhost:8080 --inbox INBOX_ID --to http://localhost:3000
   ```

   The dashboard's Agent and token sheet shows these commands for the open inbox, without the token.

6. The Delivery panel now reads “Agent connected”. Press “Replay to localhost:3000” and show the
   outcome arrive in its history without reloading.
7. End with `docs/security.md`: the ingest URL is intentionally open, while every read and replay is
   capability protected.
