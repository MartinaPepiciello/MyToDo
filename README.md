# My ToDo

A personal replacement for Microsoft To Do. It runs in the browser on a computer and a phone, can be installed like an app, works offline, and keeps every device in sync. It is hosted on your own Cloudflare account and fits the free plan.

## Publish or update it

```
npm install
npm run deploy
```

The command prints the address of the app. The first time, also choose a setup key (any long mix of letters and digits) and store it:

```
npx wrangler secret put SETUP_KEY
```

Then open `<address>/#/setup/<your key>` to create your account. Without the key nobody can, and it stops working once your account exists. After that, new people can only join through an invitation from you.

Save the recovery code you get when signing up. It is the only way back in if you forget the password.

Then, on each device:

- **Install it.** Android: open it in Chrome, menu, "Add to home screen". iPhone: open it in Safari, Share, "Add to Home Screen". Computer: the install icon in the address bar.
- **Turn on notifications** in Settings, Notifications. On an iPhone this only works after installing.

## Import tasks from a CSV file

Settings, Import and export, Choose a file. You see a summary before anything is added, and can undo it afterwards.

The file is ordinary CSV, saved as UTF-8. The first row names the columns. Only `title` is required; leave out or leave empty whatever you don't need, in any order. Text with commas, quotes or line breaks goes in double quotes, and a quote inside is doubled (`""`).

**One row per task. A step is a row of its own** whose `parent` holds the `id` of its task.

| Column | What to write |
| --- | --- |
| `title` | The task or step. Required. |
| `id` | Any number or text, unique in the file. Needed only for tasks that have steps. |
| `parent` | For a step: the `id` of the task it belongs to. Empty for tasks. |
| `list` | List name. Created if it doesn't exist. Empty means the default list, "Tasks". Steps follow their task. |
| `note` | Any text, line breaks allowed. |
| `due` | `YYYY-MM-DD` |
| `due_time` | `HH:MM`, 24-hour. Needs a `due` date. |
| `start` | `YYYY-MM-DD`, for tasks that span several days. |
| `reminders` | `YYYY-MM-DD HH:MM`, or `30 min before`. Separate several with `;` |
| `repeat` | See below. Tasks only, not steps. |
| `starred` | `yes` or `no` (Microsoft's "Important") |
| `priority` | `low`, `medium` or `high` |
| `tags` | Names separated with `;` (Microsoft's "categories") |
| `color` | One of the names shown in the app under "Column reference" |
| `section` | A heading inside the list. Created if it doesn't exist. |
| `completed` | `yes` or `no` |
| `completed_on` | `YYYY-MM-DD` |
| `created_on` | `YYYY-MM-DD` |

`repeat` understands: `every day`, `every weekday`, `every 2 weeks on Mon, Fri`, `every month`, `every year`, each optionally followed by `until 2027-06-30`, `for 5 times`, or `after completion`.

Example:

```csv
id,parent,list,title,note,due,due_time,reminders,repeat,starred,tags,completed,completed_on
1,,Groceries,Buy oat milk,,2027-01-15,,,every week,yes,shopping,no,
2,,Trip,Book flights,"Check the return times, too",2027-02-01,18:00,2027-01-31 09:00,,no,travel; urgent,no,
3,2,,Compare prices,,,,,,no,,yes,2027-01-10
4,2,,Pick seats,,,,,,no,,no,
```

Good to know:

- Tasks already in the app (same list, title, due date and completed state) are skipped, so importing the same file twice is safe.
- A completed task doesn't repeat. Import only its next, open occurrence with a `repeat`.
- Anything that can't be understood is listed in the summary with its row number.
- Files attached to tasks can't be in a CSV. Add them by hand.

## Connect an AI agent

In Muse, Claude or another agent that supports MCP, add a custom connector with the address of the app followed by `/mcp`. It sends you back to My ToDo to choose read only or read and write, and which lists it may see. Agents that can't sign in this way can use an access key from Settings, AI agents. Everything an agent changes is listed there and can be undone.

## Share with family

Open a list and choose Share to get a link. Whoever opens it creates an account or signs in, and joins that list. They never see your other lists. Settings, Account and family makes an invitation without a list. Each link works for one person and expires after 14 days. Only links from the first account let new people in.

## Privacy

- Every request for tasks, files or settings needs a signed-in session, and the server checks each item against the account asking.
- Passwords never reach the server; it stores only a salted hash.
- Visitors without an invitation only see a sign-in page.
- Three things work without a session, and only if you create them: an invitation link (it shows nothing until the person signs in), an AI agent's access, and the calendar feed, which is off until you turn it on.

## Limits

- Cloudflare's free plan allows 100,000 requests a day and 100,000 database writes a day, far more than a family needs. Past the limit the app keeps working offline and syncs later.
- Up to 1 GB in total, shared by all accounts. Files can be up to 25 MB each and 250 MB per account.
- Deleted tasks and lists can be restored for 30 days.
- Reminders reach a phone through its browser's notification service, so they need a connection.
- Attaching or first opening a file needs a connection. Everything else works offline.

## For developers

| Folder | What is in it |
| --- | --- |
| `src/` | The app (Preact) |
| `shared/` | Task rules, dates and CSV, used by both sides |
| `worker/` | The server: a Cloudflare Worker with one Durable Object that stores everything |
| `public/` | Icons, offline support, security headers |
| `tests/` | `npm test` starts a real local server and drives it with Chrome |

`npm run dev` builds the app and serves it at http://localhost:8787 with a local database.
