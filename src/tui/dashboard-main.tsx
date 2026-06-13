#!/usr/bin/env node
import React from "react";
import { render } from "ink";
import { Dashboard } from "./dashboard";

const repoRoot = process.argv[2];
const sessionId = process.argv[3];

if (!repoRoot || !sessionId) {
  console.error("Usage: jean-dashboard <repoRoot> <sessionId>");
  process.exit(1);
}

render(<Dashboard repoRoot={repoRoot} sessionId={sessionId} />);
