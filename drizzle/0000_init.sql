CREATE TABLE "destinations" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(24) NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"state" varchar(32) NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "destinations_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "distribution_centers" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(24) NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"state" varchar(32) NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"daily_capacity_tonnes" double precision NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "distribution_centers_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "inventory" (
	"id" serial PRIMARY KEY NOT NULL,
	"warehouse_id" integer NOT NULL,
	"sku" varchar(32) NOT NULL,
	"product_name" text NOT NULL,
	"quantity" integer NOT NULL,
	"reorder_level" integer NOT NULL,
	"daily_demand" double precision NOT NULL,
	"lead_time_days" integer NOT NULL,
	CONSTRAINT "inventory_wh_sku_uq" UNIQUE("warehouse_id","sku"),
	CONSTRAINT "inventory_qty_chk" CHECK ("inventory"."quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "optimization_results" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"objective" varchar(16) NOT NULL,
	"algorithm" varchar(16) NOT NULL,
	"warehouse_id" integer NOT NULL,
	"destination_id" integer NOT NULL,
	"current_path" text NOT NULL,
	"optimized_path" text NOT NULL,
	"shipment_count" integer NOT NULL,
	"total_tonnes" double precision NOT NULL,
	"current_cost" double precision NOT NULL,
	"optimized_cost" double precision NOT NULL,
	"current_hours" double precision NOT NULL,
	"optimized_hours" double precision NOT NULL,
	"current_km" double precision NOT NULL,
	"optimized_km" double precision NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "routes" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_warehouse_id" integer,
	"from_dc_id" integer,
	"to_dc_id" integer,
	"to_destination_id" integer,
	"mode" varchar(16) DEFAULT 'truck' NOT NULL,
	"distance_km" double precision NOT NULL,
	"cost_per_tonne" double precision NOT NULL,
	"transit_hours" double precision NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "routes_one_origin" CHECK (("routes"."from_warehouse_id" is not null)::int + ("routes"."from_dc_id" is not null)::int = 1),
	CONSTRAINT "routes_one_target" CHECK (("routes"."to_dc_id" is not null)::int + ("routes"."to_destination_id" is not null)::int = 1),
	CONSTRAINT "routes_positive" CHECK ("routes"."distance_km" > 0 and "routes"."cost_per_tonne" >= 0 and "routes"."transit_hours" > 0)
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" serial PRIMARY KEY NOT NULL,
	"shipment_ref" varchar(48) NOT NULL,
	"warehouse_id" integer NOT NULL,
	"dc_id" integer,
	"destination_id" integer NOT NULL,
	"ordered_at" timestamp NOT NULL,
	"promised_at" timestamp NOT NULL,
	"delivered_at" timestamp,
	"status" varchar(16) NOT NULL,
	"weight_kg" double precision NOT NULL,
	"processing_hours" double precision NOT NULL,
	"dc_dwell_hours" double precision DEFAULT 0 NOT NULL,
	"transit_hours" double precision,
	"distance_km" double precision NOT NULL,
	"route_ids" integer[] NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_shipment_ref_unique" UNIQUE("shipment_ref"),
	CONSTRAINT "shipments_status_chk" CHECK ("shipments"."status" in ('delivered','in_transit','delayed','cancelled')),
	CONSTRAINT "shipments_weight_chk" CHECK ("shipments"."weight_kg" > 0)
);
--> statement-breakpoint
CREATE TABLE "transportation_costs" (
	"id" serial PRIMARY KEY NOT NULL,
	"shipment_id" integer NOT NULL,
	"fuel_cost" double precision NOT NULL,
	"labor_cost" double precision NOT NULL,
	"toll_cost" double precision NOT NULL,
	"handling_cost" double precision NOT NULL,
	"surcharge_cost" double precision DEFAULT 0 NOT NULL,
	"total_cost" double precision NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	CONSTRAINT "transportation_costs_shipment_uq" UNIQUE("shipment_id"),
	CONSTRAINT "transportation_costs_total_chk" CHECK ("transportation_costs"."total_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "warehouses" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(24) NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"state" varchar(32) NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"storage_capacity_units" integer NOT NULL,
	"daily_capacity_tonnes" double precision NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "warehouses_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "optimization_results" ADD CONSTRAINT "optimization_results_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "optimization_results" ADD CONSTRAINT "optimization_results_destination_id_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destinations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_from_warehouse_id_warehouses_id_fk" FOREIGN KEY ("from_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_from_dc_id_distribution_centers_id_fk" FOREIGN KEY ("from_dc_id") REFERENCES "public"."distribution_centers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_to_dc_id_distribution_centers_id_fk" FOREIGN KEY ("to_dc_id") REFERENCES "public"."distribution_centers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_to_destination_id_destinations_id_fk" FOREIGN KEY ("to_destination_id") REFERENCES "public"."destinations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_dc_id_distribution_centers_id_fk" FOREIGN KEY ("dc_id") REFERENCES "public"."distribution_centers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_destination_id_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destinations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transportation_costs" ADD CONSTRAINT "transportation_costs_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_wh_idx" ON "inventory" USING btree ("warehouse_id");--> statement-breakpoint
CREATE INDEX "opt_run_idx" ON "optimization_results" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "opt_created_idx" ON "optimization_results" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "routes_from_wh_idx" ON "routes" USING btree ("from_warehouse_id");--> statement-breakpoint
CREATE INDEX "routes_from_dc_idx" ON "routes" USING btree ("from_dc_id");--> statement-breakpoint
CREATE INDEX "routes_to_dc_idx" ON "routes" USING btree ("to_dc_id");--> statement-breakpoint
CREATE INDEX "routes_to_dest_idx" ON "routes" USING btree ("to_destination_id");--> statement-breakpoint
CREATE INDEX "shipments_ordered_idx" ON "shipments" USING btree ("ordered_at");--> statement-breakpoint
CREATE INDEX "shipments_warehouse_idx" ON "shipments" USING btree ("warehouse_id");--> statement-breakpoint
CREATE INDEX "shipments_destination_idx" ON "shipments" USING btree ("destination_id");--> statement-breakpoint
CREATE INDEX "shipments_dc_idx" ON "shipments" USING btree ("dc_id");--> statement-breakpoint
CREATE INDEX "shipments_status_idx" ON "shipments" USING btree ("status");