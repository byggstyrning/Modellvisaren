/**
 * The malls every installation has (sheet-page.js: Standardmallar under + Mall),
 * made by tools/standard-malls.mjs from Solibri ITO templates. Written by that
 * script: change the templates and run it again rather than this file.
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
    ],
    "notes": [
      "Kolumnen BaseQuantities.GrossSideArea står två gånger i Solibri-mallen och tas med en gång",
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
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
    ],
    "notes": [
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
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
    ],
    "notes": [
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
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
    ],
    "notes": [
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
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
    ],
    "notes": [
      "Kolumnen BIP.ANTAL STEG (fejk) läser BIP.BSAB83 och heter så i mallen",
      "Kolumnen BIP.ANTAL STEG (fejk) står två gånger i Solibri-mallen och tas med en gång",
      "Kolumnen BIP.KUBIK BETONG (fejk) (PropertyColumn, Solibris volume) kan inte läsas här och är utelämnad",
      "Kolumnen BIP.LÄNGD TRAPPA (fejk) läser BIP.System Length och heter så i mallen",
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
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
    ],
    "notes": [
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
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
    ],
    "notes": [
      "Kolumnen Discipline (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen BIP.Area (Nettoarea från Revit) läser BIP.Area och heter så i mallen",
      "Kolumnen Enhet är en formel i Solibri (\"m2\") och är utelämnad",
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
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
    ],
    "notes": [
      "Kolumnen BATID (Solibris egen identifiering) kan inte läsas här och är utelämnad",
      "Kolumnen Model (vilken modell elementet är i) finns inte i en mall och är utelämnad"
    ]
  }
];
