/* Mail page sender - Vercel function.
   Sends one message from the /mail composer to a server-resolved set of
   Zone 7 inboxes (the zone team, all clubs, or one club + its alternates).
   The recipient list never comes from the request body.

   Requires ZONE7_SMTP_USER + ZONE7_SMTP_PASS (Gmail app password), the same
   variables api/notify-request.js uses. Without them it answers 501 and the
   page falls back to the visitor's own mail app. */

import nodemailer from "nodemailer";
import { resolveRecipients } from "./_clubs.js";
import {
  MAX_TEXT_LENGTH,
  clipLine,
  clipText,
  escapeHtml,
  htmlToPlainText,
  normalizeSignature,
  sanitizeEmailHtml,
  validateAttachments
} from "./_mail-format.js";

const TOPICS = {
  general: "General query",
  twin: "Twin club / partnership",
  exchange: "Exchange / fellowship",
  joint: "Joint service project",
  sponsor: "Sponsorship",
  media: "Media enquiry"
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false });
    return;
  }

  const smtpUser = process.env.ZONE7_SMTP_USER;
  const smtpPass = process.env.ZONE7_SMTP_PASS;
  if (!smtpUser || !smtpPass) {
    res.status(501).json({ ok: false, reason: "unconfigured" });
    return;
  }

  const body = req.body || {};
  if (body.website) {
    /* honeypot filled - answer like a success so bots do not retry */
    res.json({ ok: true });
    return;
  }

  const name = clipLine(body.name, 120);
  const email = clipLine(body.email, 160);
  const org = clipLine(body.org, 160);
  const topicKey = TOPICS[body.topic] ? body.topic : "general";
  const audience = resolveRecipients(body.mode, clipLine(body.club, 40));

  const hasHtml = typeof body.messageHtml === "string" && body.messageHtml.trim().length > 0;
  const safeHtml = hasHtml ? sanitizeEmailHtml(body.messageHtml) : "";
  const plainMessage = hasHtml
    ? clipText(htmlToPlainText(safeHtml), MAX_TEXT_LENGTH)
    : clipText(body.message, MAX_TEXT_LENGTH);

  if (!audience || !name || !email || !plainMessage || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    res.status(400).json({ ok: false, reason: "bad payload" });
    return;
  }

  const attResult = validateAttachments(body.attachments);
  if (!attResult.ok) {
    res.status(400).json({ ok: false, reason: attResult.reason });
    return;
  }

  const sig = normalizeSignature(body.signature);
  const bodyHtml = hasHtml
    ? safeHtml
    : escapeHtml(plainMessage).replace(/\n/g, "<br>");

  const topic = TOPICS[topicKey];
  const customSubject = clipLine(body.subject, 160);
  const subject = customSubject || (topic + " - " + audience.label);

  const lines = [
    "Namaste " + audience.label + " team,",
    "",
    "A message from the Zone 7 website:",
    "",
    "Name: " + name,
    "Email: " + email,
    org ? "Country / organisation: " + org : null,
    "Topic: " + topic,
    "",
    plainMessage,
    sig ? "" : null,
    sig ? "--" : null,
    ...(sig ? sig.textLines : []),
    attResult.attachments.length ? "" : null,
    attResult.attachments.length ? "Attachments: " + attResult.attachments.map((a) => a.filename).join(", ") : null,
    "",
    "Reply directly to this mail and it reaches " + name + "."
  ].filter((line) => line !== null);

  const attSummaryHtml = attResult.attachments.length
    ? `<p style="margin:12px 0 0; font-size:12px; color:#666;"><b>Attachments (${attResult.attachments.length}):</b> ${attResult.attachments.map((a) => escapeHtml(a.filename)).join(", ")}</p>`
    : "";

  const html = `<div style="font-family:Arial, sans-serif; max-width:580px; color:#1B1836;">
<h2 style="color:#E1196E; margin:0 0 4px;">${escapeHtml(subject)}</h2>
<p style="color:#666; margin:0 0 16px; font-size:13px;">${escapeHtml(topic)} · Sent from the Zone 7 mail page to <b>${escapeHtml(audience.label)}</b>.</p>
<table style="font-size:14px; border-collapse:collapse; width:100%;">
<tr><td style="padding:5px 12px 5px 0; color:#666; width:110px;"><b>Name</b></td><td>${escapeHtml(name)}</td></tr>
<tr><td style="padding:5px 12px 5px 0; color:#666;"><b>Email</b></td><td>${escapeHtml(email)}</td></tr>
${org ? `<tr><td style="padding:5px 12px 5px 0; color:#666;"><b>Organisation</b></td><td>${escapeHtml(org)}</td></tr>` : ""}
</table>
<div style="margin-top:14px; padding:14px 16px; background:#FBF4EA; border-radius:12px; font-size:14px; line-height:1.65; color:#1B1836;">${bodyHtml}${sig ? sig.html : ""}</div>
${attSummaryHtml}
<p style="color:#999; font-size:12px; margin-top:16px;">Reply to this mail to answer ${escapeHtml(name)} directly.</p>
</div>`;

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: smtpUser, pass: smtpPass }
  });

  try {
    await transporter.sendMail({
      from: `"Zone 7 Website" <${smtpUser}>`,
      to: audience.to.join(","),
      bcc: audience.bcc.length ? audience.bcc.join(",") : undefined,
      replyTo: email,
      subject,
      text: lines.join("\n"),
      html,
      attachments: attResult.attachments.length ? attResult.attachments : undefined
    });
  } catch (err) {
    console.error("send-mail failed", err);
    res.status(500).json({ ok: false, reason: "smtp error" });
    return;
  }

  res.json({
    ok: true,
    to: audience.label,
    count: audience.to.length + audience.bcc.length,
    attachments: attResult.attachments.length
  });
}
