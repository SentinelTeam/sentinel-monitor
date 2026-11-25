CREATE TABLE "auth_device_code" (
	"id" text PRIMARY KEY NOT NULL,
	"deviceCode" text NOT NULL,
	"userCode" text NOT NULL,
	"userId" text,
	"expiresAt" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"lastPolledAt" timestamp with time zone,
	"pollingInterval" integer,
	"clientId" text,
	"scope" text,
	CONSTRAINT "auth_device_code_deviceCode_unique" UNIQUE("deviceCode"),
	CONSTRAINT "auth_device_code_userCode_unique" UNIQUE("userCode")
);
--> statement-breakpoint
ALTER TABLE "auth_device_code" ADD CONSTRAINT "auth_device_code_userId_auth_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;