import { createStudioServer } from "./studio.js";

const server = createStudioServer();
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address !== "string") {
    console.log(`Configuration Studio: http://127.0.0.1:${address.port}/`);
  }
});
