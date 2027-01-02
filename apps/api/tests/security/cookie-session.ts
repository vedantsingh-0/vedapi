import request from "supertest";
import app from "../../src/index.js";

export function cookie(response: request.Response) {
  return response.headers["set-cookie"][0].split(";")[0];
}

export function sessionPost(response: request.Response, action = "refresh") {
  return request(app)
    .post("/api/auth/session/" + response.body.sessionId + "/" + action)
    .set("Cookie", cookie(response))
    .send({});
}
