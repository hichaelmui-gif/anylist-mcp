# Running on a Mac mini

This puts the server on an always-on Mac, so that Claude can use your AnyList from the web, your phone and any computer.

```
Claude → Cloudflare (your address) → tunnel → container on the Mac → AnyList
```

You need [OrbStack](https://orbstack.dev) (Docker Desktop also works) and a domain whose DNS is on Cloudflare. Allow about an hour.

Claude connects from Anthropic's servers, not from your devices, so the address must be public. A private network such as Tailscale isn't enough by itself.

## 1. Create the tunnel

In the Cloudflare dashboard, go to **Networking > Tunnels** and create a tunnel named `anylist-mcp`. Cloudflare shows an install command. Copy it and keep it for step 3, which needs the token inside it. Don't run it.

On the tunnel's **Routes** tab, choose **Add route > Published application** and enter:

- Hostname: your address, for example `anylist.example.com`
- Service URL: `http://anylist-mcp:3000`

`anylist-mcp` is the container's name, which only the tunnel in this project can see.

<details>
<summary>Using a tunnel that already runs on this Mac</summary>

Add the route to that tunnel instead, and leave the token empty in step 3. Setup prints the URL to use, such as `http://localhost:3010`.
</details>

## 2. Protect the sign-in pages

Do this before starting the server, so that the pages are never open to strangers.

First let people sign in with a code sent by email. In **Zero Trust > Integrations > Identity providers**, add **One-time PIN**. Without it, everyone would need a Cloudflare account.

Then, in **Zero Trust > Access controls > Applications**, create one **self-hosted** application holding these three addresses:

| Address | What it is |
|---|---|
| `anylist.example.com/login` | Sign-in page |
| `anylist.example.com/setup` | Where you enter your AnyList login |
| `anylist.example.com/auth` | Where the sign-in form is sent |

Add an **Allow** policy that includes your household's email addresses, and allow One-time PIN as a login method.

Keep all three in one application, so that one sign-in covers them. Leave `/auth` out and anyone can still submit passwords.

**Don't protect the whole address.** Claude must be able to reach `/mcp`, `/oauth` and `/.well-known`, which need a token of their own.

## 3. Start the server

In Terminal on the Mac mini:

```bash
git clone --branch mac-mini --recurse-submodules https://github.com/hichaelmui-gif/anylist-mcp.git
cd anylist-mcp
make mini-setup
```

It asks for the address, the allowed emails, any foods to avoid and the tunnel token, then builds and starts the server.

## 4. Check it

```bash
make mini-check
```

This tests the server, the tunnel and the protection on the sign-in pages, and says what to fix.

## 5. Connect Claude

1. In Claude's settings, open **Connectors** and add a custom connector with the URL `https://anylist.example.com/mcp`.
2. Pass the Cloudflare check with your email.
3. Create an account on the server. Use a new password of at least 12 characters, not your AnyList one.
4. Enter your AnyList login and default list, then approve.

Other people in your household do the same from their own Claude accounts.

## 6. Connect ChatGPT (optional)

You need a ChatGPT Business, Enterprise or Edu workspace. An admin or owner connects the server, on the web, not in the phone app:

1. Open **Plugins**, select the plus button, then **Add custom MCP server**. If your workspace doesn't show that, use **Workspace settings > Apps > Create**.
2. Enter a name, such as AnyList, and the URL `https://anylist.example.com/mcp`. Choose **OAuth**. If asked how to register, choose dynamic registration.
3. Sign in as in step 5 above, with your own account on this server.
4. In **Workspace settings > Apps > Drafts**, publish it.

Then each person finds AnyList among their apps in ChatGPT, connects it and signs in with their own account on this server. Colleagues may see it listed, but only the emails you allowed can create an account.

ChatGPT keeps a copy of the tools as they were when you published. After `make mini-update` brings new or changed tools, refresh them in Workspace settings and publish again.

OpenAI changes these screens often. Its current steps are in [Connecting custom MCP servers in ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

## 7. Tidy up

Once it works, remove the AnyList desktop extension, so that Claude doesn't see two copies.

## Surviving a restart

The containers restart by themselves once OrbStack is running, and OrbStack starts when someone logs in to the Mac. So:

- In OrbStack's settings, turn on **Start at login**.
- In System Settings, under **Energy**, turn on starting up automatically after a power failure.
- With FileVault on, macOS waits for a password after a restart, and nothing runs until you enter it. Automatic login avoids that, but isn't available with FileVault. Decide which matters more to you.

## Everyday commands

| Command | What it does |
|---|---|
| `make mini-check` | Test everything |
| `make mini-update` | Fetch the latest version, rebuild and restart |
| `make logs` | Watch the log |
| `make down` | Stop the server |
| `docker compose up -d` | Start it again |

To allow another person, add their email to `config/allowed-emails.txt`, then run `docker compose restart anylist-mcp`. Add them to the Cloudflare policy too.

To change the foods to avoid, edit `config/household.txt`. Plans use the new list straight away. Claude's general instructions pick it up when it next connects.

**Never run `docker compose down -v`.** The `-v` deletes the saved accounts. You could set them up again, but everyone would have to sign in again.

## Bringing in changes from the original project

The Mac mini changes live on the `mac-mini` branch. `main` stays a copy of the original:

```bash
git remote add upstream https://github.com/bobby060/anylist-mcp.git   # first time only
git fetch upstream
git merge upstream/main
git push
```

Then run `make mini-update`.

## If Claude or ChatGPT can't connect

- **The check passes but Claude or ChatGPT fails:** turn off **Bot Fight Mode** for the domain, under **Security > Bots**. It blocks their servers.
- **"Too many attempts":** ten sign-in attempts are allowed every 15 minutes from one address, and 50 in total. Wait, or restart the container.
- **Bad Gateway:** the tunnel is up but the server isn't. Run `make logs`.

## What differs from the original

- **ChatGPT.** The server accepts ChatGPT's sign-in as well as Claude's.
- **Looking and changing are separate tools.** You can always allow the first and still be asked about the second.
- **Plan to shop.** Several recipes become one shopping list, scaled to the number of people and shown for approval first. See [tools.md](tools.md#plan_to_shop).
- **Household rules.** Claude is told to use metric units. The server itself warns when a recipe or an addition names a food to avoid, whichever assistant asks.
- **Quantities.** Changing the quantity of an item already on the list now shows in the apps. If AnyList ignores the change, Claude is told. Adding an item that is already there no longer resets its quantity.
- **Deleting.** An item is deleted only by its exact name.
- **Undo.** Ask Claude to undo its last change. It remembers the last 20 until the server restarts.
- **Sign-in limits.** Repeated password guesses are refused. New passwords need 12 characters.
- **One set of sign-in addresses.** The original also accepts sign-ins at `/mcp/auth/...` and in any mix of capitals, which could slip past rules set in Cloudflare.
- **Recipe links can't reach your home network.** A recipe address must be on the public internet, not your router, your Mac or your tailnet.
- **Quieter logs.** They no longer include the contents of requests, and they are capped at about 15 MB per container.
- **Tidier long-running use.** Idle connections are closed after 12 hours.
- **A tighter container.** It has a read-only filesystem, no special privileges and a 384 MB memory limit.
