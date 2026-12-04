import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { connectAgent } from "./lib/agent";

connectAgent();
mount(App, { target: document.getElementById("app")! });
