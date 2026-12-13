import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const CLUB_RECIPIENTS = [
  "balkumari@rotaract3292.org",
  "baneshwor@rotaract3292.org",
  "libertycollege@rotaract3292.org",
  "kathmanduwest@rotaract3292.org",
  "kathmanduheight@rotaract3292.org",
  "sankhu@rotaract3292.org",
  "NewRoadCityKathmandu@rotaract3292.org",
  "sukedhara@rotaract3292.org",
  "tripureshwor@rotaract3292.org"
];

const CLUB_ALTERNATES = [
  ["rotaractclubofbalkumari@gmail.com"],
  ["rcbaneshwor@gmail.com"],
  ["raclibertycollege123@gmail.com"],
  [],
  [],
  ["Rotaractclubofsankhu@gmail.com"],
  ["racnewroadcitykathmandu@gmail.com"],
  ["s.sukedhara@rotaract3292.org"],
  []
];

async function submit(payload) {
  const source = await readFile(new URL("./api/notify-request.js", import.meta.url), "utf8");
  const executable = source
    .replace('import nodemailer from "nodemailer";', "const nodemailer = globalThis.__nodemailer;")
    .replace("export default async function handler", "async function handler")
    + "\nglobalThis.__handler = handler;";
  const messages = [];
  const context = vm.createContext({
    __nodemailer: {
      createTransport: () => ({
        sendMail: async (message) => {
          messages.push(message);
          return { accepted: [message.to] };
        }
      })
    },
    process: { env: { ZONE7_SMTP_USER: "sender@example.com", ZONE7_SMTP_PASS: "test-password" } },
    console
  });
  vm.runInContext(executable, context, { filename: "notify-request.js" });
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  await context.__handler({ method: "POST", body: payload }, response);
  return { messages, response };
}

const applicant = {
  fullname: "Test Applicant",
  email: "applicant@example.invalid",
  phone: "+977 9800000000",
  preferred_club: null,
  reason: "I would like to learn about joining.",
  dob: "2000-01-01",
  bloodgroup: "O+",
  occupation: "Student"
};

test("sends a no-preference membership request to all nine clubs with follow-up essentials only", async () => {
  const { messages, response } = await submit({
    type: "application",
    data: applicant
  });

  const clubMessages = messages.filter((message) => message.to !== "ri3292zone7@gmail.com");
  assert.equal(clubMessages.length, 9);
  assert.deepEqual(
    clubMessages.map((message) => message.to).sort(),
    [...CLUB_RECIPIENTS].sort()
  );
  for (const [index, message] of clubMessages.entries()) {
    assert.deepEqual(Array.from(message.bcc), CLUB_ALTERNATES[index]);
  }
  for (const message of clubMessages) {
    assert.match(message.text, /Test Applicant/);
    assert.match(message.text, /applicant@example\.invalid/);
    assert.match(message.text, /\+977 9800000000/);
    assert.match(message.text, /would like to learn about joining/i);
    assert.doesNotMatch(message.text, /2000-01-01|O\+|Student/);
    assert.equal(message.replyTo, "applicant@example.invalid");
  }
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.ok, true);
});

test("sends a guest visit request to every club with the guest message and reply-to address", async () => {
  const { messages } = await submit({
    type: "guest",
    data: {
      fullname: "Guest Applicant",
      email: "guest@example.invalid",
      phone: "+977 9801111111",
      preferred_club: "Rotaract Club of Sankhu",
      message: "I would like to visit a meeting."
    }
  });

  const clubMessages = messages.filter((message) => message.to !== "ri3292zone7@gmail.com");
  assert.equal(clubMessages.length, 9);
  for (const message of clubMessages) {
    assert.match(message.text, /Guest visit/);
    assert.match(message.text, /I would like to visit a meeting/);
    assert.match(message.text, /Rotaract Club of Sankhu/);
    assert.equal(message.replyTo, "guest@example.invalid");
  }
});

test("sends a preferred-club application to every club without exposing sensitive fields", async () => {
  const { messages } = await submit({
    type: "application",
    data: { ...applicant, preferred_club: "Rotaract Club of Tripureswor" }
  });

  const clubMessages = messages.filter((message) => message.to !== "ri3292zone7@gmail.com");
  assert.equal(clubMessages.length, 9);
  assert.deepEqual(
    clubMessages.map((message) => message.to).sort(),
    [...CLUB_RECIPIENTS].sort()
  );
  for (const message of clubMessages) {
    assert.match(message.text, /Tripureswor/);
    assert.doesNotMatch(message.text, /2000-01-01|O\+|Student/);
  }
});
