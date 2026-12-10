# Rongo Election Portal

## Deploy to Vercel

1. Import this repository into Vercel.
2. Add these Environment Variables in the Vercel project settings:
   - `DATABASE_URL` or `POSTGRES_URL`: a Neon PostgreSQL connection string.
   - `SESSION_SECRET`: a random string of at least 32 characters.
   - `NODE_ENV`: `production`.
   - Optionally set `INITIAL_ADMIN_USERNAME` and `INITIAL_ADMIN_PASSWORD`.
3. Deploy using the repository root as the project root.

The repository includes `api/index.js` and `vercel.json` to route all pages and APIs through the existing Express application.

**Important:** Set a Neon `DATABASE_URL` (preferred) or `POSTGRES_URL` for production. The application automatically creates and seeds the required PostgreSQL schema, including the roster and initial admin. SQLite is used only when neither PostgreSQL variable is present and is intended for local tests or local development.

## Run locally

1. Install Node.js 20 or newer and run `npm install`.
2. Copy `.env.example` to `.env`.
3. Configure a random `SESSION_SECRET` of at least 32 characters. To use Neon locally, set `DATABASE_URL` in `.env.local`; PostgreSQL environment variables take precedence over SQLite.
4. Replace `data/voters.csv` with the authoritative student register. Required columns are `student_id,name,email`; `school` and `year` are optional and default to `Education` and `Year 1`. Valid schools are Law, Education, SSAES, SASSB, and INFOCOMS.
5. Run `npm start`.

The student portal is at `http://localhost:3000/student`. Accounts are provisioned from the active voter register. Students sign in with their student ID and the initial password `student`, then must set a personal password before accessing the portal. On the first startup after this update, existing student passwords are reset to the initial password and must also be changed. Passwords are stored as scrypt hashes, and student sessions use an HttpOnly cookie.

## Admin access

Open `http://localhost:3000/admin/login` (or `/`). The initial credentials are username `admin` and password `1234567890`. The first successful login requires a new password of at least 12 characters. The dashboard and its state-changing APIs require an authenticated admin session.

Election settings, voter register, candidates, ballot positions, stations, and submitted ballots are stored in Neon PostgreSQL when configured, or in SQLite at `data/students.sqlite` for local-only fallback. Ballot and voter records use transactions. The student ballot is available only to signed-in, verified students while voting is open. Ballot selections are stored separately from voter receipts; the server rejects incomplete ballots and duplicate submissions. Admin activity refreshes automatically and shows verified registrations, submitted ballot events, and the total number of registered student accounts.

The supplied roster is demo data. This prototype is not certified for a real election; deploy only after independent security review, verified election procedures, secure operations, backups, and recovery testing.
