/* Join request email notifier - Vercel function.
   Fired by /join after a guest visit request or membership application
   is saved to Supabase. Sends three kinds of email.

   1. A notification to the zonal address so the team does not have to
      watch the dashboard. Full applicant details.
   2. A follow-up notice to every club, whether or not the person chose
       one. It includes only contact essentials so any club can reach out.

   Club mail goes to the club primary address and every alternate address
   on file, so no club inbox misses it.

   Requires ZONE7_SMTP_USER + ZONE7_SMTP_PASS (Gmail app password) and
   optionally ZONE7_NOTIFY_TO, set as Vercel environment variables.
   Without them it answers 501 and the form still works (the DB is the
   source of truth, email is best-effort). */

import nodemailer from "nodemailer";

const CLUB_EMAILS = {
  "Rotaract Club of Balkumari": {
    primary: "balkumari@rotaract3292.org",
    alternates: ["rotaractclubofbalkumari@gmail.com"]
  },
  "Rotaract Club of Baneshwor": {
    primary: "baneshwor@rotaract3292.org",
    alternates: ["rcbaneshwor@gmail.com"]
  },
  "Rotaract Club of Liberty College": {
    primary: "libertycollege@rotaract3292.org",
    alternates: ["raclibertycollege123@gmail.com"]
  },
  "Rotaract Club of Kathmandu West": {
    primary: "kathmanduwest@rotaract3292.org",
    alternates: []
  },
  "Rotaract Club of Kathmandu Height": {
    primary: "kathmanduheight@rotaract3292.org",
    alternates: []
  },
  "Rotaract Club of Sankhu": {
    primary: "sankhu@rotaract3292.org",
    alternates: ["Rotaractclubofsankhu@gmail.com"]
  },
  "Rotaract Club of New Road City Kathmandu": {
    primary: "NewRoadCityKathmandu@rotaract3292.org",
    alternates: ["racnewroadcitykathmandu@gmail.com"]
  },
  "Rotaract Club of Sukedhara": {
    primary: "sukedhara@rotaract3292.org",
    alternates: ["s.sukedhara@rotaract3292.org"]
  },
  "Rotaract Club of Tripureswor": {
    primary: "tripureshwor@rotaract3292.org",
    alternates: []
  }
};

const FIELD_LABELS = {
  fullname: "Name",
  email: "Email",
  phone: "Phone",
  age: "Age",
  dob: "Date of Birth",
  bloodgroup: "Blood Group",
  occupation: "Occupation",
  institution: "Institution",
  preferred_club: "Preferred Club",
  interests: "Interests",
  prior_experience: "Prior Experience",
  referral: "Referral",
  message: "Message",
  reason: "Reason to Join",
  contribution: "Skills / Contribution"
};

function pickFields(data) {
  return Object.entries(FIELD_LABELS)
    .map(([key, label]) => [label, data[key]])
    .filter(([, v]) => v !== undefined && v !== null && v !== "");
}

function detailsHtml(pairs) {
  return pairs
    .map(([k, v]) =>
      `<tr><td style="padding:6px 12px 6px 0; color:#666; white-space:nowrap; vertical-align:top;"><b>${escapeHtml(k)}</b></td>` +
      `<td style="padding:6px 0; vertical-align:top;">${escapeHtml(v)}</td></tr>`
    )
    .join("");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function detailsText(pairs) {
  return pairs.map(([k, v]) => `${k}: ${v}`).join("\n");
}

function buildTransporter(smtpUser, smtpPass) {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: smtpUser, pass: smtpPass }
  });
}

async function sendZone7Mail(transporter, smtpUser, type, data, pairs, subject) {
  const kind = type === "guest" ? "New guest visit request" : "New membership application";
  const html = `<div style="font-family:Arial, sans-serif; max-width:560px;">
<h2 style="color:#E1196E; margin-bottom:6px;">${kind}</h2>
<p style="color:#666; margin:0 0 18px;">Someone submitted a form on the Zone 7 website. Manage it in the admin dashboard under Join Requests.</p>
<table style="font-size:14px; border-collapse:collapse; width:100%;">${detailsHtml(pairs)}</table>
<p style="color:#999; font-size:12px; margin-top:18px;">Sent by the Zone 7 website notifier.</p>
</div>`;
  await transporter.sendMail({
    from: `"Zone 7 Website" <${smtpUser}>`,
    to: process.env.ZONE7_NOTIFY_TO || "ri3292zone7@gmail.com",
    subject,
    html,
    text: detailsText(pairs)
  });
}

async function sendClubInterestMail(transporter, smtpUser, clubName, type, data) {
  const club = { name: clubName, ...CLUB_EMAILS[clubName] };
  const kind = type === "guest" ? "guest visit request" : "membership application";
  const preferredClub = data.preferred_club || "No club selected";
  const message = type === "guest"
    ? data.message
    : data.reason;
  const pairs = [
    ["Name", data.fullname],
    ["Email", data.email],
    ["Phone", data.phone],
    ["Request", type === "guest" ? "Guest visit" : "Membership application"],
    ["Preferred Club", preferredClub],
    ["Message", message]
  ].filter(([, value]) => value !== undefined && value !== null && value !== "");

  const text = [
    `Hi ${club.name} team,`,
    "",
    `A new person submitted a ${kind} through the Zone 7 website.`,
    "",
    `Preferred club: ${preferredClub}`,
    "",
    "Please contact them soon and help them connect with a club.",
    "",
    ...detailsText(pairs).split("\n"),
    "",
    "The Zone 7 team"
  ].join("\n");

  const html = `<div style="font-family:Arial, sans-serif; max-width:560px;">
<h2 style="color:#E1196E;">A new person wants to connect with Rotaract</h2>
<p>A new ${escapeHtml(kind)} came through the Zone 7 website. Please reach out soon.</p>
<p><b>Preferred club:</b> ${escapeHtml(preferredClub)}</p>
<table style="font-size:14px; border-collapse:collapse; width:100%;">${detailsHtml(pairs)}</table>
<p style="color:#999; font-size:12px;">The Zone 7 team</p>
</div>`;

  await transporter.sendMail({
    from: `"Zone 7 Website" <${smtpUser}>`,
    to: club.primary,
    bcc: club.alternates,
    replyTo: data.email,
    subject: `New Rotaract ${type === "guest" ? "guest visit" : "membership"} interest: ${data.fullname}`,
    html,
    text
  });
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
  const type = body.type;
  const data = body.data || {};
  if (!["guest", "application"].includes(type) || !data.fullname || !data.email) {
    res.status(400).json({ ok: false, reason: "bad payload" });
    return;
  }

  const pairs = pickFields(data);
  const subject = type === "guest"
    ? `Zone 7 Guest Visit Request from ${data.fullname}`
    : `Zone 7 Membership Application from ${data.fullname}`;

  const transporter = buildTransporter(smtpUser, smtpPass);
  const jobs = [];

  for (const name of Object.keys(CLUB_EMAILS)) {
    jobs.push({
      id: "club:" + name,
      run: () => sendClubInterestMail(transporter, smtpUser, name, type, data)
    });
  }

  jobs.push({
    id: "zone7",
    run: () => sendZone7Mail(transporter, smtpUser, type, data, pairs, subject)
  });

  const results = await Promise.allSettled(jobs.map((j) => j.run()));
  const sent = results.map((r, i) => (r.status === "fulfilled" ? jobs[i].id : null)).filter(Boolean);
  results.forEach((r, i) => {
    if (r.status === "rejected") console.error("mail failed: " + jobs[i].id, r.reason);
  });

  if (sent.length === 0) {
    res.status(500).json({ ok: false, reason: "smtp error" });
    return;
  }

  res.json({ ok: true, sent });
}
