//! A presentation choice, never part of the object's identity or authority.
//! The same scalar works in a function query string, a batch item and Codex.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(try_from = "String")]
pub struct Include {
    pub(super) time: bool,
    pub(super) links: bool,
    pub(super) inputs: bool,
    pub(super) meta: bool,
    definition: bool,
}

impl Include {
    pub fn definition(self) -> bool {
        self.definition
    }
}

impl TryFrom<String> for Include {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        let mut flags = Self::default();
        for name in value.split(',') {
            let flag = match name {
                "time" => &mut flags.time,
                "links" => &mut flags.links,
                "inputs" => &mut flags.inputs,
                "meta" => &mut flags.meta,
                "definition" => &mut flags.definition,
                _ => return Err("Use comma-separated time, links, inputs, meta or definition."),
            };
            if *flag {
                return Err("Include each detail only once.");
            }
            *flag = true;
        }
        Ok(flags)
    }
}
