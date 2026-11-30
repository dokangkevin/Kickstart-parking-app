import { expect, test } from "@playwright/test";

test.describe("private launch boundary",()=>{
  test.skip(process.env.NEXT_PUBLIC_DATA_MODE!=="supabase","requires connected mode");

  test("public pages redirect to coming soon while administrator sign-in remains available",async({page})=>{
    await page.goto("/");
    await expect(page).toHaveURL(/\/coming-soon$/);
    await expect(page.getByRole("heading",{name:/Vancouver parking/})).toBeVisible();
    await page.getByRole("link",{name:"Administrator sign in"}).click();
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page.getByRole("heading",{name:"Welcome back"})).toBeVisible();
  });

  test("anonymous API requests are rejected in private mode",async({request})=>{
    const response=await request.get("/api/geocode?q=Waterfront%20Station");
    expect(response.status()).toBe(401);
  });

  test("Stripe webhook bypasses the launch gate but rejects invalid signatures",async({request})=>{
    const response=await request.post("/api/stripe/webhook",{data:"{}",headers:{"content-type":"application/json"}});
    expect(response.status()).toBe(400);
  });
});
