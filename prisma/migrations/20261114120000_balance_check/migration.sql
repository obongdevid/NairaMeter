-- Safety net: a balance can never go negative, even if application code has a bug.
ALTER TABLE "User" ADD CONSTRAINT "User_balanceKobo_nonnegative" CHECK ("balanceKobo" >= 0);
