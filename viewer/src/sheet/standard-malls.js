/**
 * The malls every installation has (sheet-page.js: Standardmallar under + Mall).
 * Our own, set up for this viewer: change them here.
 */
export const STANDARD_MALLS = [
  {
    "name": "31 (Stomme väggar) - K-nytt",
    "query": "IfcWall, BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BIP.Width",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BaseQuantities.GrossSideArea",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  },
  {
    "name": "32 (Stomme betongpelare) - K-nytt",
    "query": "IfcColumn, BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BIP.\"System Length\"",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BaseQuantities.OuterSurfaceArea",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  },
  {
    "name": "35 (Stomme stålbalkar) - K-nytt",
    "query": "IfcBeam, material *= \"Stål\", BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BIP.\"System Length\"",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BaseQuantities.OuterSurfaceArea",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Weight",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  },
  {
    "name": "35 (Stommestålpelare) - K-nytt",
    "query": "IfcColumn, BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BIP.\"System Length\"",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BaseQuantities.OuterSurfaceArea",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  },
  {
    "name": "36 (Stomme trappor) - K-nytt",
    "query": "IfcStair, BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BIP.\"System Length\"",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  },
  {
    "name": "38 (Stomme brandinklädnad) - K-nytt",
    "query": "IfcElement, BIP.Workset *= \"Brandinklädnad\", BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BaseQuantities.Length",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  },
  {
    "name": "40 (Stomme tak) - K-nytt",
    "query": "IfcWall, BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BIP.Area",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  },
  {
    "name": "61 (somkomp) - Insida yttervägg - A-nytt",
    "query": "IfcElement, BIP.Typnamn *= \"Inre fasad\", BIP.OP_Skuggobjekt != \"Yes\"",
    "columns": [
      {
        "type": "GROUP",
        "name": "class",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.BSAB83",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "storey.Name",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Husdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.OP_Ombyggnadsdel",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.TypeID",
        "format": ""
      },
      {
        "type": "GROUP",
        "name": "BIP.Typnamn",
        "format": ""
      },
      {
        "type": "SUM",
        "name": "BaseQuantities.NetSideArea",
        "format": ""
      },
      {
        "type": "COUNT",
        "name": "st",
        "format": ""
      }
    ]
  }
];
