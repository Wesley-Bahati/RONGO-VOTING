# Rongo Election Portal

## Run locally

1. Install Node.js 20 or newer and run `npm install`.
2. Copy `.env.example` to `.env`.
3. Configure a random `SESSION_SECRET` of at least 32 characters.
4. Replace `data/voters.csv` with the authoritative student register. Required columns are `student_id,name,email`; `school` and `year` are optional and default to `Education` and `Year 1`. Valid schools are Law, Education, SSAES, SASSB, and INFOCOMS.
5. Run `npm start`.

The student portal is at `http://localhost:3000/student`. Accounts are provisioned from the active voter register. Students sign in with their student ID and the initial password `student`, then must set a personal password before accessing the portal. On the first startup after this update, existing student passwords are reset to the initial password and must also be changed. Passwords are stored as scrypt hashes, and student sessions use an HttpOnly cookie.

## Admin access

Open `http://localhost:3000/admin/login` (or `/`). The initial credentials are username `admin` and password `1234567890`. The first successful login requires a new password of at least 12 characters. The dashboard and its state-changing APIs require an authenticated admin session.

Election settings, voter register, candidates, ballot positions, stations, and submitted ballots are stored in SQLite at `data/students.sqlite`. The student ballot is available only to signed-in, verified students while voting is open. Ballot selections are stored separately from voter receipts; the server rejects incomplete ballots and duplicate submissions. Admin activity refreshes automatically and shows verified registrations, submitted ballot events, and the total number of registered student accounts.

The supplied roster is demo data. This prototype is not certified for a real election; deploy only after independent security review, verified election procedures, secure operations, backups, and recovery testing.
