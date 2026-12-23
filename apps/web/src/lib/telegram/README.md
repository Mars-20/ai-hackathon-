# Telegram Bot Integration

## 📁 Structure

```
telegram/
├── trace-storage.ts    # In-memory trace storage (24h TTL)
├── user-mapping.ts     # Supabase-backed user linking
├── bot-init.ts         # Bot initialization & webhook setup
└── README.md          # This file
```

---

## 🚀 Quick Start

### 1. Environment Variables

Add to `.env.local`:
```bash
TELEGRAM_BOT_TOKEN="your-bot-token"
TELEGRAM_WEBHOOK_URL="https://your-domain.com/api/telegram/webhook"
```

### 2. Database Migration

Run on production Supabase:
```bash
psql $DATABASE_URL < supabase/migrations/20261204000000_telegram_user_links.sql
```

### 3. Deploy

Deploy to Vercel - `instrumentation.ts` will auto-register webhook on startup.

---

## 📋 Available Commands

| Command | Description | Requires Link |
|---------|-------------|---------------|
| `/start` | Welcome message with buttons | ❌ |
| `/help` | Full command list | ❌ |
| `/trace` | Last execution trace | ✅ |
| `/last [n]` | Last N traces (1-10) | ✅ |
| `/history` | Last 10 runs with stats | ✅ |
| `/stats` | Detailed usage statistics | ✅ |
| `/cost` | Cost summary | ✅ |
| `/link` | Linking instructions | ❌ |
| `/status` | System & account status | ❌ |
| `/about` | Bot information | ❌ |

---

## 🔧 Usage

### Save Trace (from agent route)

```typescript
import { saveTrace, extractTraceFromAgentRun } from "@/lib/telegram/trace-storage";

// After agent execution completes
const agentTrace = extractTraceFromAgentRun(userId, skillName, traceEvents);
saveTrace(agentTrace);
```

### Link User (from settings page)

```typescript
import { linkTelegramUser } from "@/lib/telegram/user-mapping";

const result = await linkTelegramUser(
  userId,           // AI-OS user ID
  telegramUserId,   // Telegram user ID (from bot)
  telegramUsername  // Optional
);

if (result.success) {
  console.log("User linked successfully");
}
```

### Check Link Status

```typescript
import { getUserIdFromTelegram } from "@/lib/telegram/user-mapping";

const userId = await getUserIdFromTelegram(telegramUserId);
if (userId) {
  console.log("User is linked:", userId);
} else {
  console.log("User not linked");
}
```

---

## 🔐 Security

### What is Stored
- Last 10 traces per user (in-memory, 24h TTL)
- Telegram ID ↔ AI-OS ID mapping (persistent)
- Last activity timestamp (auto-updated)

### What is NOT Stored
- Chat messages
- Command contents
- Permanent execution history

### Protection
- RLS policies on `telegram_user_links`
- Service role for webhook lookups only
- HTML escaping for XSS prevention
- Parameterized database queries
- No sensitive data in logs

---

## 🎯 Architecture

### In-Memory Storage
```
Map<userId, AgentTrace[]>
  └─ Max 10 traces per user
  └─ 24-hour TTL
  └─ Automatic cleanup
```

### Database Schema
```sql
telegram_user_links (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id),
  telegram_user_id TEXT UNIQUE,
  telegram_username TEXT,
  linked_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ
)
```

### Webhook Flow
```
Telegram → /api/telegram/webhook → Command Router
  ├─ /trace → getUserIdFromTelegram → getLastTrace → formatTraceMessage
  ├─ /history → getUserIdFromTelegram → getTraceHistory → format
  └─ /stats → getUserIdFromTelegram → getTraceHistory → calculate
```

---

## 🧪 Testing

### Manual Testing

1. **Start Bot:**
   ```bash
   curl https://your-domain.com/api/telegram/webhook
   # Should return: {"status":"ok","configured":true}
   ```

2. **Link User (SQL):**
   ```sql
   INSERT INTO telegram_user_links (user_id, telegram_user_id)
   VALUES ('your-auth-uuid', 'telegram-user-id');
   ```

3. **Send Commands:**
   - Open Telegram, find your bot
   - Send `/start` → Should get welcome
   - Send `/trace` → Should get last trace or "Link Required"

### Unit Tests (TODO)

```typescript
// trace-storage.test.ts
describe("saveTrace", () => {
  it("should save trace for valid user");
  it("should limit to 10 traces per user");
  it("should expire after 24 hours");
});

// user-mapping.test.ts
describe("getUserIdFromTelegram", () => {
  it("should return userId for linked account");
  it("should return null for unlinked account");
});
```

---

## 📊 Monitoring

### Key Metrics

1. **Webhook Success Rate**
   - Log search: `[Telegram Webhook]` in Vercel logs
   - Should have no errors under normal operation

2. **Command Usage**
   - Track which commands users send most
   - Monitor `/trace` vs `/history` ratio

3. **Link Conversion Rate**
   - `SELECT COUNT(*) FROM telegram_user_links;`

### Alert Thresholds

- 🔴 **High:** Webhook error rate >5%
- 🟡 **Medium:** No new links for 7 days
- 🟢 **Low:** Trace capture failures (non-critical)

---

## 🐛 Troubleshooting

### Bot Not Responding

1. Check webhook status:
   ```bash
   curl https://api.telegram.org/bot<TOKEN>/getWebhookInfo
   ```

2. Check Vercel function logs for `/api/telegram/webhook`

3. Verify `TELEGRAM_BOT_TOKEN` is set in Vercel

### "Link Required" Persists

1. Verify user link exists:
   ```sql
   SELECT * FROM telegram_user_links WHERE telegram_user_id = '...';
   ```

2. Check that `SUPABASE_SERVICE_ROLE_KEY` is set

3. Verify RLS policies are enabled

### No Traces Returned

1. Run an agent execution as the linked user
2. Check that `captureTraceForTelegram()` is being called
3. Traces expire after 24 hours - run a fresh execution

---

## 📚 Documentation

- **Full Commands:** `.agents/tasks/TELEGRAM-BOT-COMMANDS.md`
- **Deployment:** `.agents/tasks/TELEGRAM-DEPLOYMENT-GUIDE.md`
- **Verification:** `.agents/tasks/F-036-VERIFICATION-COMPLETE.md`
- **Summary:** `.agents/tasks/F-036-FINAL-SUMMARY.md`

---

## 🔮 Future Enhancements

- [ ] Redis migration for multi-instance support
- [ ] Rate limiting on webhook endpoint
- [ ] Webhook secret token validation
- [ ] User preferences storage
- [ ] Advanced analytics & charts
- [ ] Export data (CSV/JSON)
- [ ] Cost alerts & notifications

---

## 📞 Support

For issues or questions:
1. Check Vercel function logs first
2. Review Telegram Bot API docs: https://core.telegram.org/bots/api
3. Test webhook manually with curl
4. Check Supabase logs for database errors

---

**Version:** 1.0.0  
**Last Updated:** December 3, 2026  
**Status:** Production Ready ✅
