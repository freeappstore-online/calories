import { initApp } from "@freeappstore/sdk";

/** Only for sign-in and the hosted live app access (fas.runtime); the food log stays in this browser. */
export const fas = initApp({ appId: "calories" });
