"""В кабинеты передаются только публичные параметры соединения."""
import copy

PUBLIC_FIELDS = ("provider", "url", "key", "table")


def public_cloud(config: dict) -> dict:
    return {key: config[key] for key in PUBLIC_FIELDS if key in config}


def public_payload(payload: dict) -> dict:
    result = copy.deepcopy(payload)
    rules = result.get("hrRules")
    if isinstance(rules, dict) and isinstance(rules.get("cloud"), dict):
        rules["cloud"] = public_cloud(rules["cloud"])
    return result
