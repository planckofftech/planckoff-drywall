-- Create final_load_table table for storing dynamic excel rows
CREATE TABLE IF NOT EXISTS final_load_table (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  row_data JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Enable RLS (Row Level Security)
ALTER TABLE final_load_table ENABLE ROW LEVEL SECURITY;

-- Allow authenticated users to perform all operations
CREATE POLICY "Allow authenticated users all operations" ON final_load_table
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);
