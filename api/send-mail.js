/* Mail page sender - Vercel function.
   Sends one message from the /mail composer to a server-resolved set of
   Zone 7 inboxes (the zone team, all clubs, or one club + its alternates).
   The recipient list never comes from the request body.

   Requires ZONE7_SMTP_USER + ZONE7_SMTP_PASS (Gmail app password), the same
   variables api/notify-request.js uses. Without them it answers 501 and the
   page falls back to the visitor's own mail app. */

import nodemailer from "nodemailer";
import { resolveRecipients } from "./_clubs.js";

const TOPICS = {
  general: "General query",
  twin: "Twin club / partnership",
  exchange: "Exchange / fellowship",
  joint: "Joint service project",
  sponsor: "Sponsorship",
  media: "Media enquiry"
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function clip(value, max) {
  return String(value == null ? "" : value).trim().slice(0, max);
}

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

  const name = clip(body.name, 120);
  const email = clip(body.email, 160);
  const org = clip(body.org, 160);
  const message = clip(body.message, 4000);
  const topicKey = TOPICS[body.topic] ? body.topic : "general";
  const audience = resolveRecipients(body.mode, clip(body.club, 40));

  if (!audience || !name || !email || !message || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    res.status(400).json({ ok: false, reason: "bad payload" });
    return;
  }

  const topic = TOPICS[topicKey];
  const subject = topic + " - " + audience.label;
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
    message,
    "",
    "Reply directly to this mail and it reaches " + name + "."
  ].filter((line) => line !== null);

  const html = `<div style="font-family:Arial, sans-serif; max-width:560px;">
<h2 style="color:#E1196E; margin-bottom:4px;">${escapeHtml(topic)}</h2>
<p style="color:#666; margin:0 0 16px;">Sent from the Zone 7 mail page to <b>${escapeHtml(audience.label)}</b>.</p>
<table style="font-size:14px; border-collapse:collapse; width:100%;">
<tr><td style="padding:6px 12px 6px 0; color:#666;"><b>Name</b></td><td>${escapeHtml(name)}</td></tr>
<tr><td style="padding:6px 12px 6px 0; color:#666;"><b>Email</b></td><td>${escapeHtml(email)}</td></tr>
${org ? `<tr><td style="padding:6px 12px 6px 0; color:#666;"><b>Organisation</b></td><td>${escapeHtml(org)}</td></tr>` : ""}
</table>
<div style="margin-top:14px; padding:12px 14px; background:#FBF4EA; border-radius:10px; font-size:14px; line-height:1.6; white-space:pre-wrap;">${escapeHtml(message)}</div>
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
      html
    });
  } catch (err) {
    console.error("send-mail failed", err);
    res.status(500).json({ ok: false, reason: "smtp error" });
    return;
  }

  res.json({ ok: true, to: audience.label, count: audience.to.length + audience.bcc.length });
}
