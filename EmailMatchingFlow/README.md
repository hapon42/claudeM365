# Email Matching Flow — Power Automate

## What This Flow Does

This Power Automate flow is triggered from a **Model-Driven App** record button. It:

1. Reads the current record's name/subject
2. Searches Dataverse for all email activities with a matching subject
3. Sends an **Adaptive Card** in Microsoft Teams to the triggering user
4. User selects the email to link from a dropdown list
5. Updates the selected email's **Regarding** field to point to the current record
6. Sends a confirmation message in Teams

---

## Flow Architecture

```
[MDA Button Click]
       │
       ▼
[Trigger: When a record is selected (Dataverse)]
       │
       ▼
[Get Record Details]  ←── Gets record name/subject
       │
       ▼
[Query Matching Emails]  ←── Filters emails by subject (top 20, newest first)
       │
       ├── No emails found → [Teams: Notify user - no results]
       │
       └── Emails found
              │
              ▼
       [Build Adaptive Card choices list]
              │
              ▼
       [Post Adaptive Card in Teams & Wait]
              │
              ├── User clicks Cancel → [Teams: Notify cancelled]
              │
              └── User selects email + clicks Link
                     │
                     ▼
              [Update Email: regardingobjectid = Record ID]
                     │
                     ▼
              [Teams: Confirm success message]
```

---

## Setup Instructions

### Step 1 — Import the Flow

1. Go to [make.powerautomate.com](https://make.powerautomate.com)
2. Navigate to **My flows** → **Import** → **Import Package (Legacy)**
3. Upload the `.zip` file of this folder
4. Map connections:
   - `shared_commondataserviceforapps` → Your Dataverse/Dynamics 365 connection
   - `shared_teams` → Your Microsoft Teams connection
5. Click **Import**

### Step 2 — Configure the Trigger Table

After import, open the flow and update the trigger:

| Setting | Value |
|---------|-------|
| Table Name | Change `account` to your actual table (e.g., `incident`, `contact`) |
| Entity plural name in actions | Update `accounts` → your table plural name |
| Regarding bind in Update step | Update `regardingobjectid_account` → `regardingobjectid_<yourtable>` |

### Step 3 — Customize the Subject Matching Field

In the **Set_Subject_Filter** action, change:
```
@outputs('Get_Record_Details')?['body/name']
```
To the field in your record you want to match against, e.g.:
- Cases: `@outputs('Get_Record_Details')?['body/title']`
- Custom field: `@outputs('Get_Record_Details')?['body/your_field_name']`

### Step 4 — Add Flow to Model-Driven App

1. Open your app in **Power Apps App Designer**
2. Select the table form → open **Form Designer**
3. Go to **Command Bar** settings
4. Add a new **Command** with:
   - Label: `Link Email to Record`
   - Action: `Run flow`
   - Flow: Select `Email Matching - Link to Record`
5. Save and publish

---

## Connection Requirements

| Connector | Permission Needed |
|-----------|------------------|
| Microsoft Dataverse | Read/Write on `emails` table; Read on target table |
| Microsoft Teams | Send messages as Flow bot |

---

## Key Flow Actions Reference

| Action Name | Purpose |
|-------------|---------|
| `Get_Record_Details` | Fetches the current MDA record |
| `Set_Subject_Filter` | Stores the record name as the email subject search string |
| `Query_Matching_Emails` | Lists emails matching the subject (top 20, newest first) |
| `Build_Email_Choice_List` | Builds the dropdown choices for the Adaptive Card |
| `Post_Adaptive_Card_and_Wait` | Shows the Teams card and waits for user response |
| `Update_Email_Regarding` | Sets `regardingobjectid` on the chosen email |
| `Confirm_Link_Success` | Sends Teams success notification |

---

## Adaptive Card Preview

The Teams card sent to the user looks like this:

```
┌─────────────────────────────────────────────┐
│  Link Email to Record                        │
│  Record: Contoso Ltd                         │
│  Matching emails found: 5                    │
│                                              │
│  Select an email to link:                    │
│  ┌──────────────────────────────────────┐   │
│  │ Re: Contoso Issue | Mar 10 2026    ▼ │   │
│  └──────────────────────────────────────┘   │
│                                              │
│  [Link Email to Record]    [Cancel]          │
└─────────────────────────────────────────────┘
```

---

## Notes

- The flow searches email subjects using `contains()` — partial matches are supported
- Maximum 20 emails are returned (newest first)
- The flow must be triggered by a licensed Power Automate user
- Teams notifications are sent to the user who triggered the flow
